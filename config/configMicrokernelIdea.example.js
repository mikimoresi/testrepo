// @ts-check
/**
 * ============================================================================
 * AIKIRA MICRO-KERNEL — Scale-to-Zero Live Architecture Example
 * ============================================================================
 *
 * REGOLA D'ORO (ADR-003, ADR-004, ADR-005):
 *   I DATI (`config/aikira.example.json`) dicono COSA hai in casa, in CHE ORDINE
 *   provarlo, quali VERIFICHE INDIPENDENTI eseguire e COSA notificare.
 *   IL CODICE (Tecniche + Azioni) dice COME parlare agli adattatori e QUANDO/SE
 *   ramificare con normali `if / await / return` (zero mini-linguaggi in JSON!).
 *
 * Questo file è ESEGUITO e verificato in CI da `tests/runtime/workflow.example.test.ts`
 * contro 9 scenari end-to-end (con fake timers sui tempi reali di `aikira.example.json`).
 */

import { z } from 'zod';
import rawSettings from './aikira.example.json' with { type: 'json' };
import { parseDirectPrompt } from '../src/runtime/direct-prompt.js';
import {
  defineAction,
  defineTechnique,
  failure,
  success,
} from '../src/runtime/workflow.js';
import { parseAikiraSettings } from '../src/workflows/settings.js';

// ============================================================================
// PARTE 1 — Dati validati da `config/aikira.example.json` (single source of truth)
// ============================================================================

export const userSettings = parseAikiraSettings(rawSettings);

// ============================================================================
// STATO SIMULATO (solo per demo/test live — in produzione sono chiamate reali)
// ============================================================================

export const simulatedHomelab = {
  plugOn: false,
  supportsEnergy: true,
  osReachable: false,
  pingReachable: false,
  watts: 0,
  busy: false,
  sshPoweroffExitCode: 255, // 255 = disconnect atteso dopo `sudo -n systemctl poweroff`; 1 = sudoers mancante
  osDropsOnPoweroff: true,
  jobExitCode: 0,
  httpHealthy: true,
  telegramFail: false,
  wolAvailable: true,
  lastAgentPrompt: '',
  lastAgentCwd: '',
  lastJobArgv: /** @type {string[]} */ ([]),
  powerCutCount: 0,
  sentMessages: /** @type {Array<{ via: string; text: string }>} */ ([]),
};

// ============================================================================
// PARTE 2 — Tecniche (adattatori tipizzati in-repo; nessun plugin loader)
// ============================================================================

const telegramSend = defineTechnique({
  id: 'telegram',
  capability: 'message.send',
  description: 'Invia un messaggio tramite Telegram',
  configSchema: z.object({ chatId: z.string().min(1) }),
  async execute(_ctx, input) {
    if (simulatedHomelab.telegramFail) {
      return failure('error', 'Telegram API unreachable');
    }
    const { text } = /** @type {{ text: string }} */ (input);
    simulatedHomelab.sentMessages.push({ via: 'telegram', text });
    return success('sent');
  },
});

const emailSend = defineTechnique({
  id: 'email',
  capability: 'message.send',
  description: 'Invia un messaggio tramite Email (fallback)',
  configSchema: z.object({ to: z.email() }),
  async execute(_ctx, input) {
    const { text } = /** @type {{ text: string }} */ (input);
    simulatedHomelab.sentMessages.push({ via: 'email', text });
    return success('sent');
  },
});

const kasaPowerRead = defineTechnique({
  id: 'kasa',
  capability: 'power.read',
  description: 'Legge stato e consumi (W, se supportato) dalla presa Tapo via python-kasa --json',
  configSchema: z.object({
    host: z.string().min(1),
    offBelowWatts: z.number().positive(),
  }),
  async execute(_ctx, _input, config) {
    if (!simulatedHomelab.plugOn) {
      return success('off', {
        plugOn: false,
        ...(simulatedHomelab.supportsEnergy ? { watts: 0 } : {}),
      });
    }
    if (simulatedHomelab.supportsEnergy) {
      const isOff = simulatedHomelab.watts < config.offBelowWatts;
      return success(isOff ? 'off' : 'on', {
        plugOn: true,
        watts: simulatedHomelab.watts,
      });
    }
    // Modelli senza energy (es. Tapo P100): riporta stato relay senza campo `watts`
    return success('on', { plugOn: true });
  },
});

const kasaPowerOn = defineTechnique({
  id: 'kasa',
  capability: 'power.on',
  description: 'Accende la presa Tapo (con BIOS "Restore on AC power loss = On")',
  sideEffects: 'real',
  configSchema: z.object({
    host: z.string().min(1),
    offBelowWatts: z.number().positive(),
  }),
  async execute(ctx, _input, config) {
    // Pitfall P1 (ADR-004): se la presa è già ON e il server è soft-off (< offBelowWatts),
    // un comando `kasa on` non triggera il BIOS AC-restore -> fallisce così scatta il failover WoL.
    if (simulatedHomelab.plugOn && simulatedHomelab.watts < config.offBelowWatts) {
      ctx.journal(`kasa ${config.host}: plug already ON while host soft-off (${simulatedHomelab.watts}W)`);
      return failure('error', 'plug already ON while server is soft-off; falling back to WoL');
    }
    ctx.journal(`kasa --host ${config.host} on`);
    simulatedHomelab.plugOn = true;
    simulatedHomelab.osReachable = true;
    simulatedHomelab.pingReachable = true;
    simulatedHomelab.watts = 45;
    return success('switched_on');
  },
});

const wolPowerOn = defineTechnique({
  id: 'wol',
  capability: 'power.on',
  description: 'Invia magic packet Wake-on-LAN come fallback',
  sideEffects: 'real',
  configSchema: z.object({
    mac: z.string().min(1),
    broadcast: z.string().min(1),
  }),
  async execute(ctx, _input, config) {
    if (!simulatedHomelab.wolAvailable) {
      return failure('error', 'WoL unreachable');
    }
    ctx.journal(`wol magic packet -> ${config.mac} (${config.broadcast})`);
    simulatedHomelab.osReachable = true;
    simulatedHomelab.pingReachable = true;
    simulatedHomelab.watts = 45;
    return success('wol_sent');
  },
});

const kasaPowerCut = defineTechnique({
  id: 'kasa',
  capability: 'power.cut',
  description: 'Toglie corrente dalla presa Tapo (SOLO dopo verifica OS spento)',
  sideEffects: 'real',
  configSchema: z.object({
    host: z.string().min(1),
    offBelowWatts: z.number().positive(),
  }),
  async execute(ctx, _input, config) {
    ctx.journal(`kasa --host ${config.host} off`);
    simulatedHomelab.plugOn = false;
    simulatedHomelab.watts = 0;
    simulatedHomelab.powerCutCount++;
    return success('cut');
  },
});

const tcpOsReachable = defineTechnique({
  id: 'tcp_probe',
  capability: 'os.reachable',
  description: 'Verifica se una porta TCP (default: SSH 22 del server) risponde',
  configSchema: z.object({}),
  async execute(ctx, input) {
    const target = /** @type {{ host?: string; port?: number } | undefined} */ (input);
    const host = target?.host ?? userSettings.machine.host;
    const port = target?.port ?? userSettings.machine.sshPort;
    ctx.journal(`tcp probe ${host}:${port}`);
    return success(simulatedHomelab.osReachable ? 'up' : 'down', { host, port });
  },
});

const icmpHostPing = defineTechnique({
  id: 'ping',
  capability: 'host.ping',
  description: 'Verifica se il server risponde a ping ICMP',
  configSchema: z.object({}),
  async execute() {
    return success(simulatedHomelab.pingReachable ? 'up' : 'down');
  },
});

const sshOsIdle = defineTechnique({
  id: 'ssh',
  capability: 'os.idle',
  description: 'Controlla via SSH (utente agentico) se ci sono job o sessioni attive',
  configSchema: z.object({ user: z.string().min(1), identityFile: z.string().min(1) }),
  async execute() {
    return simulatedHomelab.busy
      ? success('busy', { reason: 'active detached unit' })
      : success('idle');
  },
});

const sshOsShutdown = defineTechnique({
  id: 'ssh',
  capability: 'os.shutdown',
  description: 'Invia `sudo -n systemctl poweroff` via SSH (exit 255 = disconnect atteso)',
  sideEffects: 'real',
  configSchema: z.object({ user: z.string().min(1), identityFile: z.string().min(1) }),
  async execute(ctx, _input, config) {
    ctx.journal(
      `spawn("ssh", ["${config.user}@${userSettings.machine.host}", "aikira-run", "poweroff"])`,
    );
    const code = simulatedHomelab.sshPoweroffExitCode;
    // Exit 1 = sudoers NOPASSWD mancante -> ERRORE HARD, mai proseguire al taglio presa!
    if (code !== 0 && code !== 255) {
      return failure('error', `sudo -n systemctl poweroff exited with code ${code}`);
    }
    if (simulatedHomelab.osDropsOnPoweroff) {
      simulatedHomelab.osReachable = false;
      simulatedHomelab.pingReachable = false;
      simulatedHomelab.watts = 2; // standby prima del taglio AC
    }
    return success('sent', { exitCode: code });
  },
});

const sshJobRun = defineTechnique({
  id: 'ssh',
  capability: 'job.run',
  description: 'Esegue script (argv) o check remoto via SSH JSON envelope su stdin (zero shell)',
  sideEffects: 'real',
  configSchema: z.object({ user: z.string().min(1), identityFile: z.string().min(1) }),
  async execute(ctx, input) {
    const req = /** @type {{ cwd: string; argv: string[]; expectExit?: number }} */ (input);
    simulatedHomelab.lastJobArgv = [...req.argv];
    ctx.journal(`ssh stdin envelope (job) in ${req.cwd}: ${JSON.stringify(req.argv)}`);
    const expected = req.expectExit ?? 0;
    if (simulatedHomelab.jobExitCode !== expected) {
      return failure('error', `command exited ${simulatedHomelab.jobExitCode} (expected ${expected})`);
    }
    return success('ok', { exitCode: simulatedHomelab.jobExitCode });
  },
});

const sshAgentRun = defineTechnique({
  id: 'ssh',
  capability: 'agent.run',
  description: 'Invia un prompt verbatim via JSON envelope su stdin al wrapper remoto',
  sideEffects: 'real',
  configSchema: z.object({ user: z.string().min(1), identityFile: z.string().min(1) }),
  async execute(ctx, input) {
    const req = /** @type {{ cwd: string; agent: string; prompt: string }} */ (input);
    simulatedHomelab.lastAgentCwd = req.cwd;
    simulatedHomelab.lastAgentPrompt = req.prompt;
    ctx.journal(`ssh stdin envelope (agent=${req.agent}) in ${req.cwd} (${req.prompt.length} chars verbatim)`);
    return success('ok', { summary: `Agente ${req.agent} completato su ${req.cwd}` });
  },
});

const httpVerifier = defineTechnique({
  id: 'http_check',
  capability: 'check.http',
  description: 'Verifica HTTP indipendente dall agente',
  configSchema: z.object({}),
  async execute(ctx, input) {
    const req = /** @type {{ url: string; expectStatus: number }} */ (input);
    ctx.journal(`GET ${req.url} (expect ${req.expectStatus})`);
    if (!simulatedHomelab.httpHealthy) {
      return failure('error', `HTTP check failed for ${req.url}: status 503`);
    }
    return success('passed');
  },
});

export const techniques = [
  telegramSend,
  emailSend,
  kasaPowerRead,
  kasaPowerOn,
  wolPowerOn,
  kasaPowerCut,
  tcpOsReachable,
  icmpHostPing,
  sshOsIdle,
  sshOsShutdown,
  sshJobRun,
  sshAgentRun,
  httpVerifier,
];

/**
 * Abortable delay using global `setTimeout` (respects `AbortSignal` and `vi.useFakeTimers()`).
 * @param {number} ms
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function sleep(ms, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(undefined);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(undefined);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

// ============================================================================
// PARTE 3 — Azioni & Workflow (Scale-to-Zero con verifiche indipendenti)
// ============================================================================

const probeOsReachable = defineAction({
  id: 'probeOsReachable',
  internal: true,
  description: 'Verifica se la porta SSH del server risponde',
  requires: ['os.reachable'],
  outcomes: ['up', 'down'],
  run: (ctx) => ctx.perform('os.reachable'),
});

const probeHostPing = defineAction({
  id: 'probeHostPing',
  internal: true,
  description: 'Verifica se il server risponde a ping ICMP',
  requires: ['host.ping'],
  outcomes: ['up', 'down'],
  run: (ctx) => ctx.perform('host.ping'),
});

const probePowerRead = defineAction({
  id: 'probePowerRead',
  internal: true,
  description: 'Legge stato/consumo dalla presa smart',
  requires: ['power.read'],
  outcomes: ['on', 'off'],
  run: (ctx) => ctx.perform('power.read'),
});

const probeOsIdle = defineAction({
  id: 'probeOsIdle',
  internal: true,
  description: 'Verifica che non ci siano job attivi sul server',
  requires: ['os.idle'],
  outcomes: ['idle', 'busy'],
  run: (ctx) => ctx.perform('os.idle'),
});

export const wakeMachine = defineAction({
  id: 'wakeMachine',
  label: 'POWER ON',
  timeoutMs: userSettings.machine.bootTimeoutMs + 15_000,
  description: 'Accende il server (Tapo kasa, fallback WoL) e verifica raggiungibilità SSH',
  requires: ['os.reachable', 'power.on'],
  outcomes: ['on', 'already_on'],
  async run(ctx) {
    return ctx.withLock('homelab-power', async () => {
      const reachable = await ctx.run(probeOsReachable);
      if (!reachable.ok) return ctx.notify(reachable);
      if (reachable.outcome === 'up') return ctx.notify(success('already_on'));

      const powered = await ctx.perform('power.on');
      if (!powered.ok) return ctx.notify(powered);

      const ready = await ctx.expect(probeOsReachable, 'up', {
        everyMs: 5_000,
        timeoutMs: userSettings.machine.bootTimeoutMs,
      });
      return ctx.notify(ready.ok ? success('on') : ready);
    });
  },
});

/**
 * Internal verified shutdown (hidden from LLM toolSchemas so an LLM can NEVER
 * invoke unconfirmed shutdown via a forged `askConfirm: false` parameter).
 */
export const shutdownVerified = defineAction({
  id: 'shutdownVerified',
  internal: true,
  label: 'POWER OFF',
  timeoutMs: 120_000,
  description: 'Spegnimento OS verificato + taglio AC (uso interno da workflow autenticati)',
  requires: ['os.reachable', 'os.idle', 'os.shutdown', 'host.ping', 'power.read', 'power.cut'],
  outcomes: ['off', 'already_off', 'busy', 'unverified'],
  async run(ctx) {
    return ctx.withLock('homelab-power', async () => {
      const power = await ctx.run(probePowerRead);
      if (!power.ok) return power;
      const plugOn = Boolean(power.data?.plugOn);
      const hasEnergy = typeof power.data?.watts === 'number';
      if (!plugOn) return success('already_off');

      const reachable = await ctx.run(probeOsReachable);
      if (!reachable.ok) return reachable;

      if (reachable.outcome === 'up') {
        const idle = await ctx.run(probeOsIdle);
        if (!idle.ok) return idle;
        if (idle.outcome !== 'idle') {
          return failure('busy', String(idle.data?.reason ?? 'server busy'));
        }

        // 1. OS poweroff (`sudo -n systemctl poweroff`; exit 255 = disconnect atteso)
        const sent = await ctx.perform('os.shutdown');
        if (!sent.ok) return sent;
      }

      // 2. Verifica OS spento: se la presa supporta energy, i Watt sotto soglia bastano;
      //    altrimenti (es. Tapo P100) TCP:22 down + ping down + margine di sicurezza.
      const sshDown = await ctx.expect(probeOsReachable, 'down', {
        everyMs: 3_000,
        timeoutMs: 60_000,
      });
      if (!sshDown.ok) {
        return failure('unverified', 'porta SSH 22 ancora aperta dopo poweroff');
      }

      const pingDown = await ctx.expect(probeHostPing, 'down', {
        everyMs: 3_000,
        timeoutMs: 30_000,
      });
      if (!pingDown.ok) {
        return failure('unverified', 'ping ancora attivo dopo poweroff');
      }

      if (hasEnergy) {
        const wattsOff = await ctx.expect(probePowerRead, 'off', {
          everyMs: 3_000,
          timeoutMs: 30_000,
        });
        if (!wattsOff.ok) {
          return failure('unverified', 'consumo presa ancora sopra soglia standby');
        }
      } else {
        await sleep(userSettings.machine.shutdownMarginMs, ctx.signal);
      }

      // 3. Solo ora si taglia la corrente sulla presa Tapo
      const cut = await ctx.perform('power.cut');
      return cut.ok ? success('off') : cut;
    });
  },
});

/**
 * Public user/LLM-facing shutdown action: takes NO input parameters and ALWAYS
 * requires explicit human confirmation (prevents prompt-injected confirmation bypass).
 */
export const shutdownMachine = defineAction({
  id: 'shutdownMachine',
  label: 'POWER OFF',
  timeoutMs: 150_000,
  description: 'Chiede conferma esplicita, spegne il server in modo verificato e taglia la presa AC',
  requires: ['os.reachable', 'os.idle', 'os.shutdown', 'host.ping', 'power.read', 'power.cut'],
  outcomes: ['off', 'already_off', 'busy', 'unverified'],
  async run(ctx) {
    const approved = await ctx.confirm('Spengo homelab e stacco la presa?', { risk: 'normal' });
    if (!approved) {
      return ctx.notify(failure('cancelled', 'rifiutato dall utente'));
    }
    const res = await ctx.run(shutdownVerified);
    return ctx.notify(res);
  },
});

const projectIds = /** @type {[string, ...string[]]} */ (Object.keys(userSettings.projects));

export const runJob = defineAction({
  id: 'runJob',
  label: 'RUN JOB',
  timeoutMs: 25 * 60_000,
  description: 'Accende il server se spento, esegue un job dichiarato, esegue verifiche indipendenti, poi ripristina alimentazione solo se tutto è verde',
  requires: ['power.read', 'os.reachable', 'power.on', 'job.run', 'agent.run', 'check.http'],
  outcomes: ['succeeded', 'verify_failed'],
  inputSchema: z.strictObject({
    project: z.enum(projectIds),
    job: z.string().min(1),
  }),
  async run(ctx, { project, job }) {
    const proj = userSettings.projects[project];
    const jobCfg = proj?.jobs[job];
    if (!proj || !jobCfg) {
      return ctx.notify(failure('error', `Unknown job "${project}/${job}"`));
    }
    const meta = { project: proj.name, job };

    return ctx.withLock('homelab-power', async () => {
      // Source of truth per "l'abbiamo acceso noi": `power.read` (non un probe TCP volatile)
      const powerBefore = await ctx.run(probePowerRead);
      if (!powerBefore.ok) return ctx.notify({ ...powerBefore, data: meta });
      const wasOff = powerBefore.outcome === 'off';

      if (wasOff) {
        ctx.setLabel('WAKING');
        const woke = await ctx.run(wakeMachine);
        if (!woke.ok) return ctx.notify({ ...woke, data: meta });
      }

      // 1. Esecuzione job (script argv oppure agent)
      ctx.setLabel(jobCfg.label);
      const ran =
        jobCfg.run.kind === 'script'
          ? await ctx.perform('job.run', { cwd: proj.cwd, argv: jobCfg.run.argv })
          : await ctx.perform('agent.run', {
              cwd: proj.cwd,
              agent: jobCfg.run.agent,
              prompt: jobCfg.run.prompt,
            });
      // Fallimento job -> lascia il server ACCESO per il debug!
      if (!ran.ok) return ctx.notify({ ...ran, data: meta });

      // 2. Verifiche indipendenti obbligatorie (l'exit code del job/agente NON basta)
      ctx.setLabel('VERIFYING');
      for (const check of jobCfg.verify) {
        let passed = false;
        let failDetail = '';

        if (check.kind === 'http') {
          const res = await ctx.perform('check.http', check);
          passed = res.ok;
          failDetail = res.detail ?? res.outcome;
        } else if (check.kind === 'remote_command') {
          const res = await ctx.perform('job.run', {
            cwd: proj.cwd,
            argv: check.argv,
            expectExit: check.expectExit,
          });
          passed = res.ok;
          failDetail = res.detail ?? res.outcome;
        } else {
          // TCP verifier: MUST check `outcome === 'up'` explicitly (probe returns ok:true for 'down')
          const res = await ctx.perform('os.reachable', { host: check.host, port: check.port });
          passed = res.ok && res.outcome === 'up';
          failDetail = res.detail ?? `${check.host}:${check.port} is ${res.outcome}`;
        }

        if (!passed) {
          return ctx.notify({
            ...failure('verify_failed', `${check.kind} check failed: ${failDetail}`),
            data: meta,
          });
        }
      }

      // 3. Spegni SOLO se acceso da noi, afterSuccess === 'restore' e TUTTE le verifiche sono passate
      if (wasOff && jobCfg.afterSuccess === 'restore') {
        ctx.setLabel('SHUTDOWN');
        const off = await ctx.run(shutdownVerified);
        if (!off.ok) {
          ctx.journal(`Homelab lasciato acceso dopo il job: ${off.outcome}`);
        }
      }

      return ctx.notify(success('succeeded', meta));
    });
  },
});

const DIRECT_PROMPT_PREFIXES = ['ask', 'chiedi'];

export const askServer = defineAction({
  id: 'askServer',
  label: 'ASK SERVER',
  timeoutMs: 15 * 60_000,
  description: 'Inoltra un prompt libero verbatim dal messaggio originale Telegram (con conferma high-risk up-front)',
  requires: ['power.read', 'os.reachable', 'power.on', 'agent.run'],
  outcomes: ['answered'],
  // Nessun campo `prompt` esposto all'LLM: un prompt inventato dall'LLM fallisce la validazione `strictObject`!
  inputSchema: z.strictObject({
    project: z.enum(projectIds).optional(),
  }).default({}),
  async run(ctx, { project }) {
    // 1. Estrazione deterministica dal MESSAGGIO ORIGINALE (mai da testo generato dall'LLM), PRIMA di accendere
    const parsed = parseDirectPrompt(ctx.meta.rawMessage ?? '', DIRECT_PROMPT_PREFIXES);
    if (!parsed) {
      return ctx.notify(
        failure('error', `Prefisso diretto mancante o prompt vuoto (attesi: ${DIRECT_PROMPT_PREFIXES.join(', ')})`),
      );
    }

    // 2. Step-up confirmation (TOTP/PIN) up-front prima di accendere o inviare qualsiasi cosa
    const approved = await ctx.confirm(
      `Confermi l'invio del prompt diretto (${parsed.prefix}:) al server?`,
      { risk: 'high' },
    );
    if (!approved) {
      return ctx.notify(failure('cancelled', 'conferma high-risk negata'));
    }

    const proj = project ? userSettings.projects[project] : undefined;
    const cwd = proj ? proj.cwd : '/srv/workspace';

    return ctx.withLock('homelab-power', async () => {
      const powerBefore = await ctx.run(probePowerRead);
      if (!powerBefore.ok) return ctx.notify(powerBefore);
      const wasOff = powerBefore.outcome === 'off';

      if (wasOff) {
        ctx.setLabel('WAKING');
        const woke = await ctx.run(wakeMachine);
        if (!woke.ok) return ctx.notify(woke);
      }

      ctx.setLabel('AGENT');
      const answer = await ctx.perform('agent.run', {
        cwd,
        agent: 'agy',
        prompt: parsed.prompt,
      });
      if (!answer.ok) {
        // Su errore lascia acceso per debug
        return ctx.notify(answer);
      }

      // Prompt libero = non verificabile oggettivamente -> shutdown solo dopo idle-check (ADR-005)
      if (wasOff) {
        ctx.setLabel('SHUTDOWN');
        const off = await ctx.run(shutdownVerified);
        if (!off.ok) ctx.journal(`Homelab lasciato acceso: ${off.outcome}`);
      }

      return ctx.notify(success('answered', { summary: answer.data?.summary ?? '' }));
    });
  },
});

export const actions = [
  probeOsReachable,
  probeHostPing,
  probePowerRead,
  probeOsIdle,
  shutdownVerified,
  wakeMachine,
  shutdownMachine,
  runJob,
  askServer,
];
