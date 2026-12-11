use anyhow::{anyhow, Result};
use emocis_core::{
    Certainty, Edge, EdgeKind, IdentityGenerator, Node, NodeIdentity, NodeKind, NodeState,
    Provenance, ProvenanceSource, SourceLocation, TemporalRange,
};
use tree_sitter::{Node as TsNode, Parser};

use super::{LanguageAdapter, ParsedFileGraph};

pub struct GoAdapter;

impl Default for GoAdapter {
    fn default() -> Self {
        Self
    }
}

impl GoAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl LanguageAdapter for GoAdapter {
    fn language_name(&self) -> &'static str {
        "go"
    }

    fn supported_extensions(&self) -> &[&'static str] {
        &["go"]
    }

    fn parse_file(
        &self,
        project_id: &str,
        file_path: &str,
        content: &str,
    ) -> Result<ParsedFileGraph> {
        let mut parser = Parser::new();
        let language = tree_sitter_go::LANGUAGE.into();
        parser
            .set_language(&language)
            .map_err(|e| anyhow!("Failed to set Go tree-sitter language: {:?}", e))?;

        let tree = parser
            .parse(content, None)
            .ok_or_else(|| anyhow!("Tree-sitter failed to parse Go file {}", file_path))?;

        let root_node = tree.root_node();
        let content_bytes = content.as_bytes();
        let mut nodes = Vec::new();
        let mut edges = Vec::new();

        let file_node_id = IdentityGenerator::for_file(file_path);
        let file_node = Node {
            id: file_node_id.clone(),
            kind: NodeKind::File,
            name: file_path.to_string(),
            project_id: project_id.to_string(),
            language: Some("go".to_string()),
            source: Some(SourceLocation {
                file: file_path.to_string(),
                start_line: 1,
                start_column: 1,
                end_line: root_node.end_position().row as u32 + 1,
                end_column: root_node.end_position().column as u32 + 1,
            }),
            identity: NodeIdentity {
                qualified_name: file_path.to_string(),
                signature: None,
            },
            state: NodeState::default(),
            provenance: Provenance::default(),
            metadata: serde_json::json!({
                "imports": collect_go_imports(root_node, content_bytes),
            }),
        };
        nodes.push(file_node);

        let mut call_counter: u32 = 0;
        walk_go_tree(
            &root_node,
            content_bytes,
            project_id,
            file_path,
            &file_node_id,
            None,
            &mut call_counter,
            &mut nodes,
            &mut edges,
        );

        Ok(ParsedFileGraph { nodes, edges })
    }
}

fn collect_go_imports(root: TsNode, code: &[u8]) -> Vec<serde_json::Value> {
    let mut imports = Vec::new();
    let mut cursor = root.walk();
    for child in root.named_children(&mut cursor) {
        if child.kind() != "import_declaration" {
            continue;
        }
        collect_import_specs(child, code, &mut imports);
    }
    imports
}

fn collect_import_specs(node: TsNode, code: &[u8], imports: &mut Vec<serde_json::Value>) {
    if node.kind() == "import_spec" {
        let path = node
            .child_by_field_name("path")
            .and_then(|n| n.utf8_text(code).ok())
            .map(|s| s.trim_matches(['"', '`']).to_string())
            .unwrap_or_default();
        if !path.is_empty() {
            let local = node
                .child_by_field_name("name")
                .and_then(|n| n.utf8_text(code).ok())
                .map(|s| s.to_string())
                .unwrap_or_else(|| path.rsplit('/').next().unwrap_or(&path).to_string());
            imports.push(serde_json::json!({
                "module": path,
                "imported": "*",
                "local": local,
            }));
        }
        return;
    }
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        collect_import_specs(child, code, imports);
    }
}

fn walk_go_tree(
    node: &TsNode,
    code: &[u8],
    project_id: &str,
    file_path: &str,
    file_node_id: &str,
    enclosing_fn_id: Option<&str>,
    call_counter: &mut u32,
    nodes: &mut Vec<Node>,
    edges: &mut Vec<Edge>,
) {
    let mut current_fn_id = enclosing_fn_id.map(str::to_string);

    match node.kind() {
        "function_declaration" | "method_declaration" => {
            if let Some(name_node) = node.child_by_field_name("name") {
                if let Ok(fn_name) = name_node.utf8_text(code) {
                    let is_method = node.kind() == "method_declaration";
                    let kind = if is_method {
                        NodeKind::Method
                    } else {
                        NodeKind::Function
                    };
                    let start = node.start_position();
                    let end = node.end_position();
                    let fn_id = IdentityGenerator::for_symbol(
                        "go",
                        file_path,
                        fn_name,
                        &kind,
                    );
                    let exported = fn_name
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_ascii_uppercase());

                    nodes.push(Node {
                        id: fn_id.clone(),
                        kind,
                        name: fn_name.to_string(),
                        project_id: project_id.to_string(),
                        language: Some("go".to_string()),
                        source: Some(SourceLocation {
                            file: file_path.to_string(),
                            start_line: start.row as u32 + 1,
                            start_column: start.column as u32 + 1,
                            end_line: end.row as u32 + 1,
                            end_column: end.column as u32 + 1,
                        }),
                        identity: NodeIdentity {
                            qualified_name: fn_name.to_string(),
                            signature: None,
                        },
                        state: NodeState::default(),
                        provenance: Provenance::default(),
                        metadata: serde_json::json!({
                            "public": exported,
                            "is_test": fn_name.starts_with("Test") && file_path.ends_with("_test.go"),
                        }),
                    });

                    edges.push(Edge {
                        id: IdentityGenerator::for_edge(file_node_id, &fn_id, "contains"),
                        from: file_node_id.to_string(),
                        to: fn_id.clone(),
                        kind: EdgeKind::Contains,
                        qualifier: serde_json::Value::Null,
                        provenance: Provenance {
                            source: ProvenanceSource::Ast,
                            confidence: 1.0,
                            certainty: Certainty::Certain,
                            evidence: Vec::new(),
                        },
                        temporal: TemporalRange::default(),
                    });

                    current_fn_id = Some(fn_id);
                }
            }
        }
        "call_expression" => {
            if let Some(caller_id) = enclosing_fn_id {
                if let Some(func_node) = node.child_by_field_name("function") {
                    if let Ok(raw_callee) = func_node.utf8_text(code) {
                        *call_counter += 1;
                        let callee_name = raw_callee
                            .rsplit('.')
                            .next()
                            .unwrap_or(raw_callee)
                            .trim();
                        if !callee_name.is_empty() {
                            let target_id = IdentityGenerator::for_symbol(
                                "go",
                                file_path,
                                callee_name,
                                &NodeKind::Function,
                            );
                            edges.push(Edge {
                                id: format!(
                                    "{}:{}",
                                    IdentityGenerator::for_edge(caller_id, &target_id, "calls"),
                                    call_counter
                                ),
                                from: caller_id.to_string(),
                                to: target_id,
                                kind: EdgeKind::Calls,
                                qualifier: serde_json::json!({
                                    "raw_callee": raw_callee,
                                    "line": node.start_position().row + 1,
                                }),
                                provenance: Provenance {
                                    source: ProvenanceSource::Ast,
                                    confidence: 0.9,
                                    certainty: Certainty::Inferred,
                                    evidence: Vec::new(),
                                },
                                temporal: TemporalRange::default(),
                            });
                        }
                    }
                }
            }
        }
        _ => {}
    }

    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        walk_go_tree(
            &child,
            code,
            project_id,
            file_path,
            file_node_id,
            current_fn_id.as_deref(),
            call_counter,
            nodes,
            edges,
        );
    }
}
