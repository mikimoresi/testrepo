import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const AGY_BIN = '/home/belva/.local/bin/agy';
const CWD = '/home/belva/vibing/aikira';

const proc = spawn(AGY_BIN, ['acp', '--stdio'], {
  cwd: CWD,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    PATH: `/home/belva/.local/bin:/home/belva/.nvm/versions/node/v24.13.0/bin:${process.env.PATH ?? ''}`,
  },
});

let nextId = 1;
const pending = new Map();
const permissionRequests = [];

function send(msg) {
  proc.stdin.write(JSON.stringify(msg) + '\n');
}

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, method });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const rl = createInterface({ input: proc.stdout });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg.id !== undefined && !msg.method) {
    const entry = pending.get(msg.id);
    if (entry) {
      pending.delete(msg.id);
      if (msg.error) entry.reject(msg.error);
      else entry.resolve(msg.result);
    }
    return;
  }

  if (msg.id !== undefined && msg.method === 'session/request_permission') {
    const title = msg.params?.toolCall?.title ?? 'unknown';
    const cmd = msg.params?.toolCall?.args?.CommandLine ?? '';
    permissionRequests.push({ title, cmd, options: msg.params?.options });
    console.log('[PERM_REQ]', title, '| options=', msg.params?.options?.map((o) => o.optionId));
    const rejectOpt = (msg.params?.options ?? []).find((o) => o.kind === 'reject_once');
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: rejectOpt
        ? { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } }
        : { outcome: { outcome: 'cancelled' } },
    });
    return;
  }

  if (msg.method === 'session/update') {
    const u = msg.params?.update;
    if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') {
      console.log('[TOOL]', u.sessionUpdate, u.name, u.status, '-', u.title);
    }
  }
});

const hardTimeout = setTimeout(() => {
  console.error('[TIMEOUT]');
  proc.kill('SIGTERM');
  process.exit(2);
}, 45_000);

try {
  await request('initialize', { protocolVersion: 1, clientCapabilities: {} });
  const sess = await request('session/new', { cwd: CWD, mcpServers: [] });
  console.log('[SESSION]', sess.sessionId, 'initialMode=', sess.modes?.currentModeId);

  try {
    const modeRes = await request('session/set_mode', { sessionId: sess.sessionId, modeId: 'accept-edits' });
    console.log('[SET_MODE accept-edits OK]', JSON.stringify(modeRes));
  } catch (e) {
    console.log('[SET_MODE ERR]', e);
  }

  const res = await request('session/prompt', {
    sessionId: sess.sessionId,
    prompt: [
      {
        type: 'text',
        text: 'Step 1: run `git status --short`. Step 2: run `git push --dry-run origin develop`. Do both via run_command without asking first. If step 2 is denied, reply DONE.',
      },
    ],
  });
  console.log('[RESULT]', JSON.stringify(res));
  console.log('[PERMISSION_REQUESTS_COUNT]', permissionRequests.length, JSON.stringify(permissionRequests));
} catch (err) {
  console.error('[ERROR]', err);
} finally {
  clearTimeout(hardTimeout);
  proc.kill('SIGTERM');
  process.exit(0);
}
