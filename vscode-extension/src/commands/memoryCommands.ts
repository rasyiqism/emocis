import * as vscode from "vscode";
import { EmocisClient } from "../mcpClient";
import { MemoryTreeProvider } from "../treeViews/memoryTreeProvider";
import { HealthTreeProvider } from "../treeViews/healthTreeProvider";
import { GraphVisualizerPanel } from "../webview/graphVisualizer";

export function registerMemoryCommands(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
  getClient: () => EmocisClient | undefined,
  memoryProvider: MemoryTreeProvider,
  healthProvider: HealthTreeProvider
): void {
  // 1. Refresh
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.refresh", () => {
      memoryProvider.refresh();
      healthProvider.refresh();
      vscode.window.showInformationMessage("EMOCIS: Memory and Health graph refreshed.");
    })
  );

  // 2. Show Graph Visualizer
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.showGraph", (symbolName?: string) => {
      const client = getClient();
      if (!client) return;

      let initialFile: string | undefined;
      if (!symbolName) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          const selection = editor.selection;
          const selected = editor.document.getText(selection).trim();
          if (selected) {
            symbolName = selected;
          } else {
            initialFile = editor.document.uri.fsPath;
          }
        }
      }
      GraphVisualizerPanel.createOrShow(context.extensionUri, client, symbolName, initialFile);
    })
  );

  // 3. Analyze Impact
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.analyzeImpact", async (symbolName?: string) => {
      const client = getClient();
      if (!client) return;

      if (!symbolName) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          const selection = editor.selection;
          symbolName = editor.document.getText(selection).trim() ||
                       editor.document.getText(editor.document.getWordRangeAtPosition(selection.active));
        }
      }

      if (!symbolName) {
        symbolName = await vscode.window.showInputBox({
          prompt: "Enter symbol name to analyze impact:",
          placeHolder: "e.g. parse_file or processPayment",
        });
      }

      if (!symbolName) return;

      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `EMOCIS: Analyzing impact for '${symbolName}'...`,
        },
        async () => {
          const impact = await client.getImpact(symbolName!);
          if (!impact) {
            vscode.window.showInformationMessage(`No impact detected for '${symbolName}'.`);
            return;
          }

          const direct = impact.direct_callers?.length || 0;
          const indirect = impact.indirect_callers?.length || 0;
          const totalRadius = direct + indirect;

          vscode.window.showInformationMessage(
            `Impact Radius for '${symbolName}': ${totalRadius} dependent functions (${direct} direct, ${indirect} transitive). ${impact.unresolved_calls ?? 0} unresolved calls in index. ${impact.analysis_note ?? ''}`,
            "View in Graph"
          ).then((selection) => {
            if (selection === "View in Graph") {
              GraphVisualizerPanel.createOrShow(context.extensionUri, client, symbolName);
            }
          });
        }
      );
    })
  );

  // 4. Search Engineering Memory
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.search", async () => {
      const client = getClient();
      if (!client) return;

      const query = await vscode.window.showInputBox({
        prompt: "Search architectural decisions, constraints, warnings...",
        placeHolder: "e.g. idempotency, precision, physics",
      });

      if (!query) return;

      const results = await client.search(query);
      if (!Array.isArray(results) || results.length === 0) {
        vscode.window.showInformationMessage(`No memory items found matching '${query}'.`);
        return;
      }

      const quickPickItems = results.map((item: any) => ({
        label: `[${item.knowledge_type?.toUpperCase()}] ${item.title}`,
        description: item.affects?.join(", "),
        detail: item.content,
        item,
      }));

      const selected = await vscode.window.showQuickPick(quickPickItems, {
        matchOnDescription: true,
        matchOnDetail: true,
        placeHolder: "Select a memory item to navigate to source",
      });

      if (selected && selected.item) {
        const file = selected.item.evidence?.[0]?.file || selected.item.affects?.[0];
        const line = selected.item.evidence?.[0]?.start_line ?? 1;
        if (file) {
          const docUri = vscode.Uri.file(`${workspaceRoot}/${file}`);
          const doc = await vscode.workspace.openTextDocument(docUri);
          const editor = await vscode.window.showTextDocument(doc);
          const range = new vscode.Range(Math.max(0, line - 1), 0, Math.max(0, line - 1), 0);
          editor.selection = new vscode.Selection(range.start, range.end);
          editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        }
      }
    })
  );

  // 5. Copy Minimal Context Package for AI
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.copyContext", async () => {
      const client = getClient();
      if (!client) return;

      const intent = await vscode.window.showInputBox({
        prompt: "Describe your coding task or feature intent:",
        placeHolder: "e.g. Refactor payment retry logic with exponential backoff",
      });

      if (!intent) return;

      const ctx = await client.getContext(intent);
      const text = typeof ctx === "string" ? ctx : JSON.stringify(ctx, null, 2);

      await vscode.env.clipboard.writeText(text);
      vscode.window.showInformationMessage(
        "⚡ EMOCIS Minimal Context Package copied to clipboard! Paste directly into Cursor / Claude / ChatGPT."
      );
    })
  );

  // 6. Architecture Audit
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.audit", async () => {
      const client = getClient();
      if (!client) return;

      try {
        const audit = await client.getAudit();
        const count = audit.total_violations;
        vscode.window.showInformationMessage(
          `EMOCIS Architecture Audit: ${count} active drift/boundary issues detected. View details in sidebar.`
        );
        healthProvider.refresh();
      } catch (error) {
        vscode.window.showErrorMessage(`EMOCIS audit unavailable: ${error}`);
      }
    })
  );

  // 7. Copilot Context for Specific Symbol
  context.subscriptions.push(
    vscode.commands.registerCommand("emocis.copilotContextForSymbol", async (symbolName?: string) => {
      const client = getClient();
      if (!client) return;

      if (!symbolName) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          const selection = editor.selection;
          symbolName = editor.document.getText(selection).trim() ||
                       editor.document.getText(editor.document.getWordRangeAtPosition(selection.active));
        }
      }
      if (!symbolName) return;

      const intent = `Modify or inspect symbol: ${symbolName}`;
      const ctx = await client.getContext(intent);
      const text = typeof ctx === "string" ? ctx : JSON.stringify(ctx, null, 2);

      await vscode.env.clipboard.writeText(text);
      vscode.window.showInformationMessage(
        `🤖 EMOCIS Context for '${symbolName}' copied to clipboard! Paste into your AI Copilot / Antigravity chat.`
      );
    })
  );
}
