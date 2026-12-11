use emocis_cclg::{GoAdapter, LanguageAdapter};
use emocis_core::{EdgeKind, NodeKind};

#[test]
fn test_go_adapter_parsing() {
    let adapter = GoAdapter::new();
    let code = r#"
package main

import (
    "fmt"
    "myapp/internal/auth"
)

type Server struct{}

func (s *Server) HandleRequest() {
    auth.VerifyToken()
    fmt.Println("ok")
}

func helper() {}

func main() {
    helper()
}
"#;
    let graph = adapter.parse_file("proj-go", "cmd/server/main.go", code).unwrap();

    let fn_names: Vec<_> = graph
        .nodes
        .iter()
        .filter(|n| n.kind == NodeKind::Function || n.kind == NodeKind::Method)
        .map(|n| n.name.as_str())
        .collect();

    assert!(fn_names.contains(&"HandleRequest"));
    assert!(fn_names.contains(&"helper"));
    assert!(fn_names.contains(&"main"));

    let call_raws: Vec<_> = graph
        .edges
        .iter()
        .filter(|e| e.kind == EdgeKind::Calls)
        .filter_map(|e| e.qualifier["raw_callee"].as_str())
        .collect();

    assert!(call_raws.contains(&"auth.VerifyToken"));
    assert!(call_raws.contains(&"fmt.Println"));
    assert!(call_raws.contains(&"helper"));
}
