import * as vscode from "vscode";
import * as path from "path";
import { EmocisClient } from "../mcpClient";

const WATCHED_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".rs", ".py", ".go", ".md", ".vue", ".svelte"
]);

export function setupAutoRefreshWatcher(
  context: vscode.ExtensionContext,
  outputChannel: vscode.OutputChannel,
  getClient: () => EmocisClient | undefined,
  onRefresh: () => void
): void {
  let autoRefreshTimeout: NodeJS.Timeout | undefined;
  let isIndexing = false;

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const ext = path.extname(doc.fileName).toLowerCase();
      if (WATCHED_EXTENSIONS.has(ext)) {
        if (autoRefreshTimeout) clearTimeout(autoRefreshTimeout);
        autoRefreshTimeout = setTimeout(async () => {
          if (isIndexing) return;
          isIndexing = true;
          const fileName = path.basename(doc.fileName);
          outputChannel.appendLine(`[EMOCIS] Document saved: ${fileName}. Running incremental re-index...`);
          statusBarItem.text = "$(sync~spin) EMOCIS: Indexing...";
          statusBarItem.show();

          try {
            const client = getClient();
            if (client) {
              await client.mapProject(false);
            }
          } catch (err: any) {
            outputChannel.appendLine(`[EMOCIS] Auto re-index warning: ${err?.message || err}`);
          } finally {
            statusBarItem.hide();
            isIndexing = false;
            onRefresh();
          }
        }, 1500);
      }
    })
  );
}
