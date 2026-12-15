import type { OrcaWorkerApi } from 'orca/worker';

import { Router, type RouterHost } from './controllers/router.ts';
// oxlint-disable-next-line import/no-unassigned-import -- brings in the declare module 'orca' block that types the phpantom.* requests; the file has no runtime value
import './protocol.ts';
import type { WorkspaceRow } from './services/locate/workspaces.ts';
import { aggregate, renderStatus, type StatusBarUpdate } from './services/status.ts';

// Why a short cache: every open lists the workspaces, and a few seconds old is fresh enough.
const WORKSPACE_LIST_TTL_MS = 10_000;

let router: Router | null = null;

/** The settings as the router takes them: a blank path is no path, and downloads are on unless turned off. */
function readSettings(values: Record<string, unknown>): {
  phpantomPath: string;
  allowDownload: boolean;
} {
  return {
    allowDownload: values.allowDownload !== false,
    phpantomPath: typeof values.phpantomPath === 'string' ? values.phpantomPath.trim() : '',
  };
}

async function deactivate(): Promise<void> {
  const active = router;
  router = null;
  await active?.dispose();
}

export { deactivate, readSettings };

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  let workspaces: { rows: Promise<WorkspaceRow[]>; at: number } | null = null;
  const status = (update: StatusBarUpdate): void => {
    orca.host.call('statusBar.update', update).catch((error: unknown) => {
      orca.log(`status bar update failed: ${String(error)}`);
    });
  };
  const host: RouterHost = {
    async listWorkspaces(options) {
      if (
        options?.fresh === true ||
        !workspaces ||
        Date.now() - workspaces.at > WORKSPACE_LIST_TTL_MS
      ) {
        const rows = orca.host.call('workspace.list').then(({ workspaces: list }) =>
          list.map((row): WorkspaceRow => ({
            branch: row.branch,
            hostId: row.hostId,
            id: row.id,
            name: row.name,
            path: row.path,
          }))
        );
        const cached = { at: Date.now(), rows };
        workspaces = cached;
        rows.catch(() => {
          if (workspaces === cached) {
            workspaces = null;
          }
        });
      }
      return workspaces.rows;
    },
    log: (message) => {
      orca.log(message);
    },
    async openEditor(workspaceId, path) {
      await orca.host.call('editor.open', { path, workspaceId });
    },
    post(event, payload, options) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the router posts the declared phpantom.* events, typed where they are built, and the Outbox carries each payload as unknown
      orca.panels.post(event as 'phpantom.status', payload as never, options);
    },
    async settings() {
      return readSettings(await orca.settings.get());
    },
    status,
  };
  const active = new Router(host);
  router = active;

  orca.panels.handle('phpantom.open', async (input, context) =>
    active.open(input, { panel: context.panel.id })
  );
  orca.panels.handle('phpantom.change', async (input) => active.change(input));
  orca.panels.handle('phpantom.request', async (input, context) =>
    active.request(input, context.signal)
  );
  orca.panels.handle('phpantom.close', async (input) => active.close(input));
  orca.panels.handle('phpantom.navigate', async (input) => active.navigate(input));
  orca.panels.handle('phpantom.gitBaseline', async (input) => active.gitBaseline(input));
  orca.panels.handle('phpantom.gitBlame', async (input) => active.gitBlame(input));
  orca.panels.handle('phpantom.peek', async (input) => active.peek(input));
  orca.panels.handle('phpantom.ping', async (input) => active.ping(input));
  orca.commands.register('phpantom.status', () => active.describe());
  orca.commands.register('phpantom.restart', async () => active.restartAll());
  orca.settings.onDidChange(() => {
    active.forgetBinary();
  });

  await orca.host.call('statusBar.update', renderStatus(aggregate([]))).catch((error: unknown) => {
    orca.log(`status bar update failed: ${String(error)}`);
  });
}
