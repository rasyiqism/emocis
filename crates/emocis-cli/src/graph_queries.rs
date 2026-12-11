use emocis_cclg::GraphAnalyzer;
use emocis_core::{EdgeKind, Node, NodeKind, SqliteStore};
use emocis_memory::health::GraphMeasurements;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

pub fn build_project_graph(store: &SqliteStore, project_id: &str) -> anyhow::Result<Value> {
    let graph = GraphMeasurements::compute(store, project_id)?;
    let nodes = store.find_nodes_by_project(project_id)?;
    let node_by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    let mut fn_counts: HashMap<String, usize> = HashMap::new();
    let mut type_counts: HashMap<String, usize> = HashMap::new();
    let mut langs: HashMap<String, String> = HashMap::new();

    for node in &nodes {
        let Some(src) = &node.source else { continue };
        if let Some(lang) = &node.language {
            langs.entry(src.file.clone()).or_insert_with(|| lang.clone());
        }
        match node.kind {
            NodeKind::Function | NodeKind::Method | NodeKind::Constructor => {
                *fn_counts.entry(src.file.clone()).or_insert(0) += 1;
            }
            NodeKind::Class
            | NodeKind::Struct
            | NodeKind::Interface
            | NodeKind::Enum
            | NodeKind::Type => {
                *type_counts.entry(src.file.clone()).or_insert(0) += 1;
            }
            _ => {}
        }
    }

    let cycle_files: HashSet<&str> = graph
        .dependency_cycles
        .iter()
        .flat_map(|c| c.iter().map(|s| s.as_str()))
        .collect();

    let files_json: Vec<Value> = graph
        .files
        .iter()
        .map(|f| {
            json!({
                "file": f.file,
                "language": langs.get(&f.file).cloned().unwrap_or_else(|| "unknown".to_string()),
                "function_count": fn_counts.get(&f.file).copied().unwrap_or(0),
                "type_count": type_counts.get(&f.file).copied().unwrap_or(0),
                "fan_in": f.fan_in,
                "fan_out": f.fan_out,
                "in_cycle": cycle_files.contains(f.file.as_str()),
            })
        })
        .collect();

    let mut edge_counts: BTreeMap<(String, String), usize> = BTreeMap::new();
    for edge in store.get_edges_by_project(project_id)? {
        if edge.kind != EdgeKind::Calls {
            continue;
        }
        let (Some(caller), Some(callee)) = (
            node_by_id.get(edge.from.as_str()),
            node_by_id.get(edge.to.as_str()),
        ) else {
            continue;
        };
        if caller.kind == NodeKind::CallSite {
            continue;
        }
        let (Some(from_src), Some(to_src)) = (&caller.source, &callee.source) else {
            continue;
        };
        if from_src.file != to_src.file {
            *edge_counts
                .entry((from_src.file.clone(), to_src.file.clone()))
                .or_insert(0) += 1;
        }
    }

    let edges_json: Vec<Value> = edge_counts
        .into_iter()
        .map(|((from_file, to_file), call_count)| {
            let in_cycle = cycle_files.contains(from_file.as_str())
                && cycle_files.contains(to_file.as_str());
            json!({
                "from_file": from_file,
                "to_file": to_file,
                "call_count": call_count,
                "in_cycle": in_cycle,
            })
        })
        .collect();

    Ok(json!({
        "files": files_json,
        "edges": edges_json,
        "cycles": graph.dependency_cycles,
    }))
}

pub fn build_file_graph(
    store: &SqliteStore,
    project_id: &str,
    requested_file: &str,
) -> anyhow::Result<Value> {
    let nodes = store.find_nodes_by_project(project_id)?;
    let target_file = resolve_project_file(&nodes, requested_file);

    let node_by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut types = Vec::new();
    let mut functions = Vec::new();
    let mut file_node_ids = HashSet::new();

    for node in &nodes {
        let Some(src) = &node.source else { continue };
        if src.file != target_file {
            continue;
        }
        file_node_ids.insert(node.id.as_str());
        match node.kind {
            NodeKind::Class
            | NodeKind::Struct
            | NodeKind::Interface
            | NodeKind::Enum
            | NodeKind::Type => {
                types.push(json!({
                    "name": node.name,
                    "kind": format!("{:?}", node.kind),
                    "line": src.start_line,
                }));
            }
            NodeKind::Function | NodeKind::Method | NodeKind::Constructor => {
                functions.push(json!({
                    "name": node.name,
                    "kind": format!("{:?}", node.kind),
                    "line": src.start_line,
                    "public": node.metadata["public"].as_bool().unwrap_or(false),
                }));
            }
            _ => {}
        }
    }

    let mut internal_counts: BTreeMap<(String, String), usize> = BTreeMap::new();
    let mut incoming_counts: BTreeMap<(String, String, String, u32), usize> = BTreeMap::new();
    let mut outgoing_counts: BTreeMap<(String, String, String, u32), usize> = BTreeMap::new();

    for edge in store.get_edges_by_project(project_id)? {
        if edge.kind != EdgeKind::Calls {
            continue;
        }
        let Some(caller) = node_by_id.get(edge.from.as_str()) else {
            continue;
        };
        if caller.kind == NodeKind::CallSite {
            continue;
        }
        let callee_opt = node_by_id.get(edge.to.as_str()).copied();
        let caller_in_file = file_node_ids.contains(caller.id.as_str());

        if caller_in_file {
            if let Some(callee) = callee_opt {
                if let Some(callee_src) = &callee.source {
                    if callee_src.file == target_file {
                        *internal_counts
                            .entry((caller.name.clone(), callee.name.clone()))
                            .or_insert(0) += 1;
                    } else {
                        *outgoing_counts
                            .entry((
                                caller.name.clone(),
                                callee_src.file.clone(),
                                callee.name.clone(),
                                callee_src.start_line,
                            ))
                            .or_insert(0) += 1;
                    }
                }
            } else if let Some(raw) = edge.qualifier["raw_callee"].as_str() {
                *outgoing_counts
                    .entry((
                        caller.name.clone(),
                        "external".to_string(),
                        raw.to_string(),
                        0,
                    ))
                    .or_insert(0) += 1;
            }
        } else if let Some(callee) = callee_opt {
            if file_node_ids.contains(callee.id.as_str()) {
                if let Some(caller_src) = &caller.source {
                    *incoming_counts
                        .entry((
                            caller_src.file.clone(),
                            caller.name.clone(),
                            callee.name.clone(),
                            caller_src.start_line,
                        ))
                        .or_insert(0) += 1;
                }
            }
        }
    }

    let internal_calls: Vec<Value> = internal_counts
        .into_iter()
        .map(|((from_fn, to_fn), count)| json!({ "from_fn": from_fn, "to_fn": to_fn, "count": count }))
        .collect();
    let incoming: Vec<Value> = incoming_counts
        .into_iter()
        .map(|((from_file, from_fn, to_fn, line), count)| {
            json!({ "from_file": from_file, "from_fn": from_fn, "to_fn": to_fn, "line": line, "count": count })
        })
        .collect();
    let outgoing: Vec<Value> = outgoing_counts
        .into_iter()
        .map(|((from_fn, to_file, to_fn, line), count)| {
            json!({ "from_fn": from_fn, "to_file": to_file, "to_fn": to_fn, "line": line, "count": count })
        })
        .collect();

    let knowledge: Vec<Value> = store
        .list_knowledge_items(project_id)?
        .into_iter()
        .filter(|k| {
            k.evidence
                .iter()
                .any(|e| e.file.as_deref() == Some(target_file.as_str()))
        })
        .map(|k| {
            json!({
                "title": k.title,
                "knowledge_type": format!("{:?}", k.knowledge_type),
                "line": k.evidence.first().and_then(|e| e.start_line),
            })
        })
        .collect();

    Ok(json!({
        "file": target_file,
        "types": types,
        "functions": functions,
        "internal_calls": internal_calls,
        "incoming": incoming,
        "outgoing": outgoing,
        "knowledge": knowledge,
    }))
}

pub fn build_symbol_graph(
    store: &SqliteStore,
    project_id: &str,
    symbol: &str,
) -> anyhow::Result<Value> {
    let nodes = store.find_nodes_by_project(project_id)?;
    let target = nodes
        .iter()
        .find(|n| {
            n.name == symbol
                && matches!(
                    n.kind,
                    NodeKind::Function | NodeKind::Method | NodeKind::Constructor
                )
        })
        .or_else(|| nodes.iter().find(|n| n.name == symbol));

    let Some(target) = target else {
        return Ok(json!({
            "target": { "name": symbol, "kind": "Unknown", "file": null, "line": null },
            "callers": [],
            "callees": [],
            "impact_radius": 0,
        }));
    };

    let callers_raw = store.get_callers(&target.id)?;
    let callees_raw = store.get_callees(&target.id)?;

    let callers = dedup_symbol_neighbors(callers_raw.into_iter().map(|(_, n)| n));
    let callees = dedup_symbol_neighbors(callees_raw.into_iter().map(|(_, n)| n));

    let impact = GraphAnalyzer::new(store).analyze_impact(symbol)?;
    let impact_radius = impact.direct_callers.len() + impact.indirect_callers.len();

    Ok(json!({
        "target": {
            "name": target.name,
            "kind": format!("{:?}", target.kind),
            "file": target.source.as_ref().map(|s| s.file.as_str()),
            "line": target.source.as_ref().map(|s| s.start_line),
        },
        "callers": callers,
        "callees": callees,
        "impact_radius": impact_radius,
    }))
}

fn dedup_symbol_neighbors(iter: impl Iterator<Item = Node>) -> Vec<Value> {
    let mut map: BTreeMap<(String, String, String, u32), usize> = BTreeMap::new();
    for node in iter {
        let file = node
            .source
            .as_ref()
            .map(|s| s.file.clone())
            .unwrap_or_default();
        let line = node.source.as_ref().map(|s| s.start_line).unwrap_or(0);
        *map.entry((node.name, format!("{:?}", node.kind), file, line))
            .or_insert(0) += 1;
    }
    map.into_iter()
        .map(|((name, kind, file, line), count)| {
            json!({
                "name": name,
                "kind": kind,
                "file": if file.is_empty() { Value::Null } else { Value::String(file) },
                "line": if line == 0 { Value::Null } else { json!(line) },
                "count": count,
            })
        })
        .collect()
}

fn resolve_project_file(nodes: &[Node], requested: &str) -> String {
    let norm = requested.replace('\\', "/");
    let mut best: Option<&str> = None;
    for node in nodes {
        let Some(src) = &node.source else { continue };
        let candidate = src.file.as_str();
        if candidate == norm {
            return candidate.to_string();
        }
        if norm.ends_with(candidate) && best.is_none_or(|b| candidate.len() > b.len()) {
            best = Some(candidate);
        }
    }
    best.unwrap_or(requested).to_string()
}
