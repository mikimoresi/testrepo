// @ts-check
/**
 * ============================================================================
 * MICRO-KERNEL: conversione 1-a-1 di `configAbstractionIdea.example.js`
 * ============================================================================
 *
 * REGOLA D'ORO:
 *   I DATI (Parte 1) dicono COSA hai in casa, in CHE ORDINE provarlo e COSA dire.
 *   IL CODICE (Parte 2 e 3) dice COME parlare all'hardware e QUANDO/SE ramificare
 *   con normali `if / await / return` (zero mini-linguaggi in JSON!).
 *
 * Mappa 1-a-1 con `configAbstractionIdea.example.js`:
 * ┌────────────────────────────────────────────┬──────────────────────────────────────────────┐
 * │ configAbstractionIdea.example.js           │ configMicrokernelIdea.example.js             │
 * ├────────────────────────────────────────────┼──────────────────────────────────────────────┤
 * │ techniques_config.GPIO.pins                │ userSettings.techniques.gpio                 │
 * │ techniques_config.X.actions.Y.param        │ userSettings.capabilities[cap].override.X    │
 * │ actions_config.Y.ssh.default: true         │ userSettings.capabilities[cap].order         │
 * │ fallback_actions / required_actions_fb     │ userSettings.messages[action][outcome]       │
 * │ actions.X.techniques.T.description         │ defineTechnique({ id, capability, ... })     │
 * │ returns: { on, off }                       │ outcomes: ['on', 'off'] + messages           │
 * │ required_actions { expect, interval, ... } │ await ctx.expect(action, 'idle', { ... })    │
 * │ success_check_actions                      │ await ctx.expect(...) dopo ctx.perform(...)  │
 * │ requiresConfirmation: true                 │ await ctx.confirm('...', { risk })           │
 * │ user_projects.workflows.release            │ projects[*].release + releaseProject         │
 * └────────────────────────────────────────────┴──────────────────────────────────────────────┘
 *
 * Nota: in produzione Parte 2 e 3 vivono dentro `src/packs/homelab/`;
 * qui sono nello stesso file solo per poterle confrontare affiancate alla tua bozza.
 * Questo file è anche ESEGUITO e verificato in CI da `tests/runtime/workflow.example.test.ts`!
 */

import { z } from 'zod';
import {
  defineAction,
  defineTechnique,
  failure,
  success,
} from '../src/runtime/workflow.js';

// ============================================================================
// PARTE 1 — userSettings: SOLO DATI (configurazione utente, zero logica!)
// ============================================================================

export const userSettings = {
  // 1a. COSA hai in casa (dichiarato UNA volta sola per tecnica).
  //     Una tecnica non elencata qui è automaticamente disattivata.
  techniques: {
    gpio: { powerPin: 17, ledPin: 27, pulseMs: 400 },
    smart_plug: { brand: 'shelly', host: '192.0.2.20', onAboveWatts: 15 },
    ssh_command: { host: 'homelab.lan', user: 'agent' },
    agy_acp: { host: 'homelab.lan', user: 'agent', model: 'gemini-4-hydrogen', effort: 'medium' },
    telegram: { chatId: 'TELEGRAM_CHAT_ID' },
    email: { to: 'you@example.com' },
    // Nota: `wake_on_lan` e `whatsapp` non sono elencati qui -> non verranno mai usati.
  },

  // 1b. COME lo usi: ordine esplicito (array = deterministico!) + override per capability.
  //     Se la prima tecnica fallisce, il Micro-Kernel prova automaticamente la seconda.
  capabilities: {
    'machine.state': {
      order: ['gpio', 'smart_plug', 'ssh_command'],
    },
    'machine.load': {
      order: ['ssh_command'],
    },
    'power.on': {
      order: ['gpio', 'smart_plug'],
    },
    'power.off': {
      // Prima spegnimento pulito via SSH; GPIO solo come ultima risorsa e con impulso 300ms
      order: ['ssh_command', 'gpio'],
      override: {
        gpio: { pulseMs: 300 },
        ssh_command: { command: 'sudo shutdown -h now' },
      },
    },
    'agent.run': {
      order: ['agy_acp'],
    },
    'message.send': {
      // Se Telegram è giù, il failover passa automaticamente ad Email!
      order: ['telegram', 'email'],
    },
  },

  // 1c. COSA dire all'utente per ogni azione e per ogni esito specifico.
  //     Validato all'avvio dal Micro-Kernel: un typo nel nome azione o esito blocca il boot!
  messages: {
    wakeMainMachine: {
      on: 'Homelab acceso e pronto',
      already_on: 'Homelab era già acceso',
      timeout: 'Non riesco ad accendere homelab: {detail}',
    },
    shutdownMainMachine: {
      off: 'Homelab spento correttamente',
      already_off: 'Homelab era già spento',
      busy: 'Homelab sta lavorando, non lo spengo ({detail})',
      cancelled: 'Spegnimento annullato',
      timeout: 'Non riesco a spegnere homelab: {detail}',
    },
    releaseProject: {
      released: 'Rilascio di {project} completato ({prUrl})',
      cancelled: 'Rilascio di {project} annullato ({detail})',
      error: 'Rilascio di {project} fallito: {detail}',
    },
    askServer: {
      answered: '{summary}',
      cancelled: 'Richiesta sul server annullata ({detail})',
      error: 'Errore dal server: {detail}',
    },
  },

  // 1d. Workspace root & Progetti: dati letti dal pack (il Micro-Kernel ignora le chiavi extra).
  workspaceRoot: '/srv/workspace',
  projects: {
    // Esempio A — progetto multi-cartella rilasciato da un agente (`agy acp`) seguendo il runbook
    'demo-suite': {
      name: 'Demo Suite',
      description: 'Multi-repo forecast platform (web app + companion crawler worker)',
      cwd: '/srv/workspace/demo-suite',
      addDirs: ['/srv/workspace/demo-crawler'],
      release: {
        kind: /** @type {'agent'} */ ('agent'),
        basePrompt: 'Release Demo Suite following .agents/doc_driven_dev/procedures/release.md',
        // Whitelist chiusa di estensioni consentite (niente keyword fragili: l'LLM sceglie dall'enum!)
        allowedExtras: {
          crawler: 'and also release the companion crawler worker',
        },
        shutdownAfter: true,
      },
    },
    // Esempio B — progetto semplice rilasciato con comandi shell deterministici (0 token LLM)
    'demo-app': {
      name: 'Demo Web App',
      description: 'Example single-repo app on homelab',
      cwd: '/srv/workspace/demo-app',
      addDirs: [],
      release: {
        kind: /** @type {'shell'} */ ('shell'),
        testCmd: 'npm test',
        publishCmd: 'npm run release',
        shutdownAfter: true,
      },
    },
  },
};

// ============================================================================
// SOLO PER LA DEMO/TEST: stato finto di homelab + coda messaggi inviati
// ============================================================================

export const simulatedHomelab = {
  powered: false,
  busy: false,
  testsPass: true,
  telegramFail: false,
  agentNeedsExec: false,
  lastAgentPrompt: '',
  lastAgentCwd: '',
  sentMessages: /** @type {Array<{ via: string; text: string }>} */ ([]),
};

// ============================================================================
// PARTE 2 — Tecniche (il COME concreto, foglia riutilizzabile)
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
  configSchema: z.object({ to: z.string().email() }),
  async execute(_ctx, input) {
    const { text } = /** @type {{ text: string }} */ (input);
    simulatedHomelab.sentMessages.push({ via: 'email', text });
    return success('sent');
  },
});

const gpioMachineState = defineTechnique({
  id: 'gpio',
  capability: 'machine.state',
  description: 'Legge lo stato elettrico dal pin PWR_LED via optoaccoppiatore',
  configSchema: z.object({ ledPin: z.number().int() }),
  async execute() {
    return success(simulatedHomelab.powered ? 'on' : 'off');
  },
});

const smartPlugMachineState = defineTechnique({
  id: 'smart_plug',
  capability: 'machine.state',
  description: 'Legge il consumo in Watt dalla presa smart',
  configSchema: z.object({
    brand: z.string(),
    host: z.string(),
    onAboveWatts: z.number().positive(),
  }),
  async execute() {
    return success(simulatedHomelab.powered ? 'on' : 'off');
  },
});

const sshMachineState = defineTechnique({
  id: 'ssh_command',
  capability: 'machine.state',
  description: 'Verifica la raggiungibilità via SSH',
  configSchema: z.object({ host: z.string(), user: z.string() }),
  async execute() {
    return success(simulatedHomelab.powered ? 'on' : 'off');
  },
});

const sshMachineLoad = defineTechnique({
  id: 'ssh_command',
  capability: 'machine.load',
  description: 'Controlla via SSH se ci sono job o sessioni attive (idle-check)',
  configSchema: z.object({ host: z.string(), user: z.string() }),
  async execute() {
    return simulatedHomelab.busy
      ? success('busy', { reason: 'training job active' })
      : success('idle');
  },
});

const gpioPowerOn = defineTechnique({
  id: 'gpio',
  capability: 'power.on',
  description: 'Invia impulso GPIO al jumper PWR_SW tramite optoaccoppiatore',
  configSchema: z.object({
    powerPin: z.number().int(),
    pulseMs: z.number().int().min(50).max(2_000).default(400),
  }),
  async execute(ctx, _input, config) {
    ctx.journal(`GPIO pin ${config.powerPin}: pulse ${config.pulseMs}ms`);
    simulatedHomelab.powered = true;
    return success('pulsed');
  },
});

const smartPlugPowerOn = defineTechnique({
  id: 'smart_plug',
  capability: 'power.on',
  description: 'Riattiva la presa smart (con BIOS "Restore on AC Power Loss")',
  configSchema: z.object({ brand: z.string(), host: z.string() }),
  async execute() {
    simulatedHomelab.powered = true;
    return success('switched_on');
  },
});

const sshPowerOff = defineTechnique({
  id: 'ssh_command',
  capability: 'power.off',
  description: 'Spegnimento pulito via SSH (esegue shutdown atomico sul server)',
  configSchema: z.object({
    host: z.string(),
    user: z.string(),
    command: z.string().default('sudo shutdown -h now'),
  }),
  async execute(ctx, _input, config) {
    ctx.journal(`SSH ${config.user}@${config.host}: ${config.command}`);
    simulatedHomelab.powered = false;
    return success('shutdown_sent');
  },
});

const gpioPowerOff = defineTechnique({
  id: 'gpio',
  capability: 'power.off',
  description: 'Impulso GPIO su PWR_SW (solo ultima risorsa se SSH non risponde)',
  configSchema: z.object({
    powerPin: z.number().int(),
    pulseMs: z.number().int().min(50).max(2_000).default(400),
  }),
  async execute(ctx, _input, config) {
    ctx.journal(`GPIO fallback pin ${config.powerPin}: pulse ${config.pulseMs}ms`);
    simulatedHomelab.powered = false;
    return success('pulsed');
  },
});

const sshShellRun = defineTechnique({
  id: 'ssh_command',
  capability: 'shell.run',
  description: 'Esegue un comando shell deterministico sul server remoto',
  configSchema: z.object({ host: z.string(), user: z.string() }),
  async execute(ctx, input) {
    const { command } = /** @type {{ cwd: string; command: string }} */ (input);
    ctx.journal(`remote shell: ${command}`);
    if (command.includes('test') && !simulatedHomelab.testsPass) {
      return failure('error', '2 unit tests failed');
    }
    return success('ok', {
      prUrl: 'https://git.example.com/demo-app/pull/42',
      summary: 'Shell release succeeded',
    });
  },
});

// Tecnica ACP: esegue un prompt sull'agente remoto e pretende un OUTPUT STRUTTURATO
// (non prosa libera da far re-interpretare a un secondo LLM!).
// Se l'agente tenta di eseguire un comando in modalità default, richiama `ctx.confirm`
// con `{ risk: 'high' }` così il channel (es. Telegram) chiede il PIN da `.env`!
const acpAgentRun = defineTechnique({
  id: 'agy_acp',
  capability: 'agent.run',
  description: 'Esegue un prompt via agy acp sul server con output strutturato e permessi HITL',
  configSchema: z.object({
    host: z.string(),
    user: z.string(),
    model: z.string().optional(),
    effort: z.enum(['low', 'medium', 'high', 'xhigh']).default('medium'),
  }),
  async execute(ctx, input, config) {
    const req = /** @type {{
      cwd: string;
      addDirs?: string[];
      prompt: string;
      requireExecConfirm?: boolean;
    }} */ (input);

    simulatedHomelab.lastAgentPrompt = req.prompt;
    simulatedHomelab.lastAgentCwd = req.cwd;
    ctx.journal(`ACP ${config.model ?? 'default'} (${config.effort}) in ${req.cwd}`);

    // Simulazione del `session/request_permission` di `agy acp`:
    // scatta SOLO se l'agente ha davvero bisogno di eseguire comandi o creare file!
    if (simulatedHomelab.agentNeedsExec && req.requireExecConfirm) {
      const cmdTitle = 'python3 analyze_metrics.py';
      const unlocked = await ctx.confirm(
        `Per continuare serve eseguire "${cmdTitle}". Confermi?`,
        { risk: 'high' },
      );
      if (!unlocked) {
        return failure('cancelled', 'conferma high-risk negata');
      }
    }

    return success('ok', {
      prUrl: 'https://git.example.com/demo-suite/pull/99',
      summary: `Completato su ${req.cwd}`,
    });
  },
});

export const techniques = [
  telegramSend,
  emailSend,
  gpioMachineState,
  smartPlugMachineState,
  sshMachineState,
  sshMachineLoad,
  gpioPowerOn,
  smartPlugPowerOn,
  sshPowerOff,
  gpioPowerOff,
  sshShellRun,
  acpAgentRun,
];

// ============================================================================
// PARTE 3 — Azioni & Workflow (il COSA e il QUANDO/SE in codice lineare)
// ============================================================================

export const sendMessage = defineAction({
  id: 'sendMessage',
  internal: true,
  description: 'Invia un messaggio di notifica all utente',
  outcomes: ['sent'],
  inputSchema: z.object({ text: z.string().min(1) }),
  run: (ctx, input) => ctx.perform('message.send', input),
});

export const checkMachineState = defineAction({
  id: 'checkMachineState',
  internal: true,
  description: 'Controlla se homelab è acceso o spento',
  outcomes: ['on', 'off'],
  run: (ctx) => ctx.perform('machine.state'),
});

export const checkMachineBusyness = defineAction({
  id: 'checkMachineBusyness',
  internal: true,
  description: 'Controlla se homelab è libero (idle) o sta eseguendo lavori (busy)',
  outcomes: ['idle', 'busy'],
  run: (ctx) => ctx.perform('machine.load'),
});

export const wakeMainMachine = defineAction({
  id: 'wakeMainMachine',
  label: 'POWER ON',
  timeoutMs: 120_000,
  description: 'Accende homelab se spento e verifica che sia davvero acceso',
  outcomes: ['on', 'already_on'],
  async run(ctx) {
    return ctx.withLock('homelab-power', async () => {
      const state = await ctx.run(checkMachineState);
      if (!state.ok) return ctx.notify(state);
      if (state.outcome === 'on') return ctx.notify(success('already_on'));

      const started = await ctx.perform('power.on');
      if (!started.ok) return ctx.notify(started);

      const ready = await ctx.expect(checkMachineState, 'on', {
        everyMs: 10_000,
        timeoutMs: 100_000,
      });
      return ctx.notify(ready.ok ? success('on') : ready);
    });
  },
});

export const shutdownMainMachine = defineAction({
  id: 'shutdownMainMachine',
  label: 'POWER OFF',
  timeoutMs: 120_000,
  description: 'Spegne homelab solo se è acceso, libero (idle) e confermato',
  outcomes: ['off', 'already_off', 'busy'],
  inputSchema: z.object({ askConfirm: z.boolean().default(true) }).default({ askConfirm: true }),
  async run(ctx, { askConfirm }) {
    return ctx.withLock('homelab-power', async () => {
      const state = await ctx.run(checkMachineState);
      if (!state.ok) return ctx.notify(state);
      if (state.outcome === 'off') return ctx.notify(success('already_off'));

      const idle = await ctx.expect(checkMachineBusyness, 'idle', {
        everyMs: 10_000,
        timeoutMs: 120_000,
      });
      if (!idle.ok) return ctx.notify(failure('busy', idle.detail ?? 'server busy'));

      if (askConfirm && !(await ctx.confirm('Spengo homelab?', { risk: 'normal' }))) {
        return ctx.notify(failure('cancelled', 'rifiutato dall utente'));
      }

      const turnedOff = await ctx.perform('power.off');
      if (!turnedOff.ok) return ctx.notify(turnedOff);

      const verified = await ctx.expect(checkMachineState, 'off', {
        everyMs: 3_000,
        timeoutMs: 30_000,
      });
      return ctx.notify(verified.ok ? success('off') : verified);
    });
  },
});

// ============================================================================
// WORKFLOW 1 — releaseProject (supporta sia progetti 'agent' sia 'shell')
// Usa un enum Zod chiuso per `extras` (mai keyword matching fragile!)
// ============================================================================

const projectIds = /** @type {[string, ...string[]]} */ (Object.keys(userSettings.projects));

export const releaseProject = defineAction({
  id: 'releaseProject',
  label: 'RELEASE',
  timeoutMs: 15 * 60_000,
  description: 'Accende homelab se spento, rilascia un progetto (via agente o shell), poi rispegne se acceso da noi',
  outcomes: ['released'],
  inputSchema: z.object({
    project: z.enum(projectIds),
    // Whitelist chiusa: l'LLM capisce italiano e negazioni ("NON il crawler"), ma può scegliere solo valori leciti
    extras: z.array(z.enum(['crawler'])).default([]),
  }),
  async run(ctx, { project, extras }) {
    const proj = userSettings.projects[/** @type {keyof typeof userSettings.projects} */ (project)];
    const meta = { project: proj.name };

    return ctx.withLock('homelab-power', async () => {
      // 1. Accendi se spento
      const state = await ctx.run(checkMachineState);
      if (!state.ok) return ctx.notify({ ...state, data: meta });

      const weTurnedItOn = state.outcome === 'off';
      if (weTurnedItOn) {
        ctx.setLabel('WAKING');
        const woke = await ctx.run(wakeMainMachine);
        if (!woke.ok) return ctx.notify({ ...woke, data: meta });
      }

      // 2. Esegui il rilascio (ramo `agent` via ACP oppure ramo `shell` deterministico)
      let published;
      const releaseCfg = proj.release;

      if (releaseCfg.kind === 'agent') {
        ctx.setLabel('AGENT RELEASE');
        const extraLines = extras
          .map((key) => releaseCfg.allowedExtras[key])
          .filter(Boolean);
        const prompt = [releaseCfg.basePrompt, ...extraLines].join(' ');

        published = await ctx.perform('agent.run', {
          cwd: proj.cwd,
          addDirs: proj.addDirs,
          prompt,
        });
        // Se fallisce -> ritorna subito e lascia homelab ACCESO per il debug!
        if (!published.ok) return ctx.notify({ ...published, data: meta });
      } else {
        ctx.setLabel('TESTING');
        const tests = await ctx.perform('shell.run', {
          cwd: proj.cwd,
          command: releaseCfg.testCmd,
        });
        if (!tests.ok) {
          const proceed = await ctx.confirm(`Test falliti su ${proj.name}. Continuo comunque?`);
          if (!proceed) {
            return ctx.notify({ ...failure('cancelled', tests.detail ?? 'tests failed'), data: meta });
          }
        }

        ctx.setLabel('RELEASING');
        published = await ctx.perform('shell.run', {
          cwd: proj.cwd,
          command: releaseCfg.publishCmd,
        });
        if (!published.ok) return ctx.notify({ ...published, data: meta });
      }

      // 3. Spegni SOLO se l abbiamo acceso noi, il rilascio è andato a buon fine ed è idle
      if (weTurnedItOn && proj.release.shutdownAfter) {
        ctx.setLabel('SHUTDOWN');
        const off = await ctx.run(shutdownMainMachine, { askConfirm: false });
        if (!off.ok) {
          ctx.journal(`Homelab lasciato acceso dopo il rilascio: ${off.outcome}`);
        }
      }

      return ctx.notify(
        success('released', { ...meta, prUrl: published.data?.prUrl ?? '' }),
      );
    });
  },
});

// ============================================================================
// WORKFLOW 2 — askServer (domanda/analisi verbatim sul server + PIN on-demand!)
// Se `agy acp` legge solo file -> nessun PIN; al primo tentativo di eseguire
// comandi/script chiede il PIN una volta sola per sbloccare la sessione.
// ============================================================================

export const askServer = defineAction({
  id: 'askServer',
  label: 'ASK SERVER',
  timeoutMs: 10 * 60_000,
  description: 'Inoltra una domanda verbatim all agente sul server (con PIN se deve eseguire comandi)',
  outcomes: ['answered'],
  inputSchema: z.object({
    prompt: z.string().min(1),
    project: z.enum(projectIds).optional(),
  }),
  async run(ctx, { prompt, project }) {
    const proj = project
      ? userSettings.projects[/** @type {keyof typeof userSettings.projects} */ (project)]
      : undefined;
    const cwd = proj ? proj.cwd : userSettings.workspaceRoot;
    const addDirs = proj ? proj.addDirs : [];

    return ctx.withLock('homelab-power', async () => {
      const state = await ctx.run(checkMachineState);
      if (!state.ok) return ctx.notify(state);

      const weTurnedItOn = state.outcome === 'off';
      if (weTurnedItOn) {
        ctx.setLabel('WAKING');
        const woke = await ctx.run(wakeMainMachine);
        if (!woke.ok) return ctx.notify(woke);
      }

      ctx.setLabel('ANALYZING');
      const answer = await ctx.perform('agent.run', {
        cwd,
        addDirs,
        prompt,
        // Dati puri (JSON-serializzabili): la tecnica usa `ctx.confirm(..., { risk: 'high' })`
        requireExecConfirm: true,
      });
      if (!answer.ok) {
        // On explicit user denial (nothing broken to debug), shut down if we woke homelab.
        if (weTurnedItOn && answer.outcome === 'cancelled') {
          ctx.setLabel('SHUTDOWN');
          const off = await ctx.run(shutdownMainMachine, { askConfirm: false });
          if (!off.ok) ctx.journal(`Homelab lasciato acceso: ${off.outcome}`);
        }
        return ctx.notify(answer);
      }

      if (weTurnedItOn) {
        ctx.setLabel('SHUTDOWN');
        const off = await ctx.run(shutdownMainMachine, { askConfirm: false });
        if (!off.ok) ctx.journal(`Homelab lasciato acceso: ${off.outcome}`);
      }

      return ctx.notify(success('answered', { summary: answer.data?.summary ?? '' }));
    });
  },
});

export const actions = [
  sendMessage,
  checkMachineState,
  checkMachineBusyness,
  wakeMainMachine,
  shutdownMainMachine,
  releaseProject,
  askServer,
];
