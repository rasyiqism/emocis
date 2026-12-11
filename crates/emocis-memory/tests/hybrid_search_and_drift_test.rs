use chrono::Utc;
use emocis_core::{
    Edge, EdgeKind, KnowledgeItem, KnowledgeStatus, KnowledgeType, Node, NodeIdentity, NodeKind,
    NodeState, Provenance, SourceLocation, SqliteStore, TemporalRange,
};
use emocis_memory::{DriftDetector, MemoryEngine};
use std::fs;

#[test]
fn test_hybrid_search_matches_morphological_variants() {
    let store = SqliteStore::open_in_memory().unwrap();
    let project_id = "proj-hybrid";
    store.insert_project(project_id, "Hybrid", ".").unwrap();

    let item = KnowledgeItem {
        id: "k-auth".to_string(),
        project_id: project_id.to_string(),
        knowledge_type: KnowledgeType::Decision,
        title: "Authentication Token Rotation".to_string(),
        content: "Use short-lived JWT tokens with refresh token rotation.".to_string(),
        status: KnowledgeStatus::Active,
        confidence: 1.0,
        evidence: Vec::new(),
        affects: Vec::new(),
        tags: vec!["security".to_string()],
        created_at: Utc::now(),
        updated_at: Utc::now(),
    };
    store.insert_knowledge_item(&item).unwrap();

    let engine = MemoryEngine::new(&store);
    // "autentikasi" is Indonesian/morphological variant of "authentication" (no exact FTS5 match)
    let results = engine.search_for_project(project_id, "autentikasi").unwrap();
    assert!(
        results.iter().any(|r| r.id == "k-auth"),
        "Hybrid trigram search should surface 'Authentication Token Rotation' for 'autentikasi'"
    );
}

#[test]
fn test_configurable_layer_boundary_rules() {
    let temp_dir = std::env::temp_dir().join(format!("emocis_rules_{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_dir);
    fs::create_dir_all(temp_dir.join(".emocis")).unwrap();
    fs::write(
        temp_dir.join(".emocis/rules.json"),
        r#"{
  "layers": [
    {
      "name": "domain",
      "path_prefix": "src/domain/",
      "forbid_imports_from": ["src/infra/"]
    }
  ]
}"#,
    )
    .unwrap();

    let store = SqliteStore::open_in_memory().unwrap();
    let project_id = "proj-rules";
    store
        .insert_project(project_id, "Rules", temp_dir.to_str().unwrap())
        .unwrap();

    let domain_fn = Node {
        id: "fn:domain".to_string(),
        kind: NodeKind::Function,
        name: "placeOrder".to_string(),
        project_id: project_id.to_string(),
        language: Some("typescript".to_string()),
        source: Some(SourceLocation {
            file: "src/domain/order.ts".to_string(),
            start_line: 10,
            start_column: 1,
            end_line: 20,
            end_column: 1,
        }),
        identity: NodeIdentity {
            qualified_name: "placeOrder".to_string(),
            signature: None,
        },
        state: NodeState::default(),
        provenance: Provenance::default(),
        metadata: serde_json::json!({}),
    };
    let infra_fn = Node {
        id: "fn:infra".to_string(),
        kind: NodeKind::Function,
        name: "saveToPostgres".to_string(),
        project_id: project_id.to_string(),
        language: Some("typescript".to_string()),
        source: Some(SourceLocation {
            file: "src/infra/db.ts".to_string(),
            start_line: 5,
            start_column: 1,
            end_line: 12,
            end_column: 1,
        }),
        identity: NodeIdentity {
            qualified_name: "saveToPostgres".to_string(),
            signature: None,
        },
        state: NodeState::default(),
        provenance: Provenance::default(),
        metadata: serde_json::json!({}),
    };
    store.insert_node(&domain_fn).unwrap();
    store.insert_node(&infra_fn).unwrap();
    store
        .insert_edge(&Edge {
            id: "edge:1".to_string(),
            from: domain_fn.id.clone(),
            to: infra_fn.id.clone(),
            kind: EdgeKind::Calls,
            qualifier: serde_json::Value::Null,
            provenance: Provenance::default(),
            temporal: TemporalRange::default(),
        })
        .unwrap();

    let detector = DriftDetector::new(&store);
    let report = detector.run_audit(project_id).unwrap();
    assert!(
        report
            .violations
            .iter()
            .any(|v| v.title.contains("Layer Boundary Violation (domain)")),
        "Expected layer boundary violation, got: {:?}",
        report.violations
    );

    let _ = fs::remove_dir_all(&temp_dir);
}
