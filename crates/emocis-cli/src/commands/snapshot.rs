use crate::common::{current_project_id, open_or_init_store};
use chrono::Utc;
use colored::*;
use emocis_cclg::BehavioralDiffEngine;
use emocis_core::Snapshot;
use emocis_memory::MemoryEngine;
use std::env;
use std::process::Command;

pub fn execute(
    list: bool,
    diff: Option<String>,
    target: &str,
    message: Option<String>,
) -> anyhow::Result<()> {
    let cwd = env::current_dir()?;
    let project_id = current_project_id()?;
    let store = open_or_init_store()?;

    if list {
        let snapshots = store.list_snapshots(&project_id)?;
        println!("\n{}", "■ SAVED PROJECT SNAPSHOTS".bold().magenta());
        if snapshots.is_empty() {
            println!("  Belum ada snapshot tersimpan. Jalankan `project snapshot` untuk membuat.");
        } else {
            for snap in snapshots {
                println!(
                    "  • {}  [{}]  branch={}  {}",
                    snap.id.cyan(),
                    snap.created_at.to_rfc3339().dimmed(),
                    snap.branch.as_deref().unwrap_or("-"),
                    snap.message.as_deref().unwrap_or("")
                );
            }
        }
        return Ok(());
    }

    if let Some(base_id) = diff {
        let engine = BehavioralDiffEngine::new(&store);
        let report = engine.compare_snapshots(&base_id, target)?;
        println!(
            "\n{}",
            format!("■ BEHAVIORAL GRAPH DIFF ({} -> {})", report.base_snapshot, report.target_snapshot)
                .bold()
                .magenta()
        );
        println!("  Total perubahan edge: {}", report.total_changes.to_string().yellow());
        for change in &report.changes {
            println!("  • [{:?}] {}", change.change_type, change.detail);
        }
        return Ok(());
    }

    let (commit_hash, branch) = git_head_info();
    let short_hash = if commit_hash.len() > 8 {
        &commit_hash[..8]
    } else {
        &commit_hash
    };
    let snapshot_id = format!("snapshot:{}:{}", short_hash, Utc::now().timestamp());
    let snapshot = Snapshot {
        id: snapshot_id.clone(),
        project_id: project_id.clone(),
        commit_hash,
        branch,
        author: None,
        message,
        created_at: Utc::now(),
    };
    store.insert_snapshot(&snapshot)?;
    let captured_edges = store.capture_snapshot_edges(&snapshot_id, &project_id)?;

    let engine = MemoryEngine::new(&store);
    let toc = engine.generate_toc(&project_id)?;

    println!("\n{}", "■ PROJECT STATUS SNAPSHOT".bold().magenta());
    println!("  Snapshot ID  : {}", snapshot_id.cyan());
    println!("  Lokasi Proyek: {}", cwd.display());
    println!("  Waktu Indeks : {}", snapshot.created_at.to_rfc2822());
    println!("  Edges Disimpan: {}", captured_edges.to_string().yellow());

    let total_items: usize = toc.sections.iter().map(|s| s.items.len()).sum();
    println!(
        "  Total Pengetahuan Terekam: {}",
        total_items.to_string().yellow()
    );

    for s in toc.sections {
        if !s.items.is_empty() {
            println!("\n  {}", s.title.bold());
            for item in s.items.iter().take(3) {
                println!("    • {}", item.title);
            }
            if s.items.len() > 3 {
                println!("    ... dan {} item lainnya", s.items.len() - 3);
            }
        }
    }

    Ok(())
}

fn git_head_info() -> (String, Option<String>) {
    let hash = Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "working-tree".to_string());

    let branch = Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    (hash, branch)
}
