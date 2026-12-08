/**
 * ============================================================================
 * TWIN IN JAVASCRIPT PURO DI `bus.ts` (con spiegazioni in italiano)
 * ============================================================================
 *
 * Event Bus generico e privo di dipendenze esterne, progettato per runtime
 * edge a basso consumo attivi 24/7 (es. Raspberry Pi Zero 2 W).
 *
 * Invarianti fondamentali (identiche alla versione TypeScript):
 * - Zero dipendenze e zero allocazioni di array durante `emit()` (si itera
 *   direttamente sul `Set` dei listener).
 * - Ogni iscrizione restituisce una funzione esplicita di disiscrizione
 *   (`unsubscribe`) per evitare memory leak su dispositivi sempre accesi.
 * - Sia le eccezioni sincrone (`throw`) sia i rifiuti asincroni (`Promise`
 *   rifiutate) vengono isolati: un listener difettoso (es. simulatore WebSocket)
 *   non blocca mai gli altri listener dello stesso evento (es. canale Telegram
 *   o macchina a stati del display).
 *
 * Differenze principali rispetto a `bus.ts`:
 * - In JavaScript puro non esistono tipi statici (`type`, `interface`, generics
 *   `<Events>` o `as`): i controlli di tipo spariscono a runtime e rimangono
 *   solo la logica effettiva e le strutture dati.
 * - Al posto del modificatore `private` di TypeScript (che esiste solo in fase
 *   di compilazione), qui usiamo i campi privati nativi di JavaScript (`#`),
 *   che garantiscono incapsulamento reale anche a runtime.
 */

export class TypedEventBus {
  /**
   * Mappa che associa ogni nome di evento (chiave) a un `Set` di funzioni
   * listener registrate per quell'evento.
   *
   * Perché `Map` + `Set` invece di un oggetto `{}` + array `[]`?
   * - `Map` gestisce aggiunte/rimozioni frequenti in modo pulito senza collisioni
   *   con le proprietà del prototipo (es. `toString`, `constructor`).
   * - `Set` impedisce di registrare due volte lo stesso identico listener,
   *   rimuove in tempo O(1) con `.delete()` e può essere iterato direttamente
   *   senza creare copie di array.
   */
  #listeners = new Map();

  /**
   * Callback invocata quando un listener fallisce (in modo sincrono o asincrono).
   */
  #onListenerError;

  /**
   * @param {object} [options] - Opzioni di configurazione opzionali.
   * @param {(event: string, error: unknown) => void} [options.onListenerError]
   *   Gestore personalizzato per gli errori lanciati dai listener.
   */
  constructor(options = {}) {
    // Operatore nullish coalescing (`??`): usa `options.onListenerError` se
    // fornito (diverso da `null` o `undefined`), altrimenti usa il gestore
    // predefinito che stampa l'errore su `console.error`.
    this.#onListenerError =
      options.onListenerError ??
      ((event, error) => {
        console.error(`[EventBus] Listener failed for "${String(event)}":`, error);
      });
  }

  /**
   * Registra un listener per un determinato evento.
   *
   * @param {string} event - Nome dell'evento a cui iscriversi.
   * @param {(payload: any) => void | Promise<void>} listener - Funzione da eseguire.
   * @returns {() => void} Funzione di disiscrizione (disposer) da chiamare per
   *   rimuovere il listener quando non serve più.
   */
  on(event, listener) {
    // Recupera il Set di listener già esistente per questo evento.
    let bucket = this.#listeners.get(event);

    // Se è il primo listener per questo evento, crea un nuovo Set e salvalo
    // nella Map (allocazione pigra: nessun bucket vuoto viene tenuto in memoria).
    if (!bucket) {
      bucket = new Set();
      this.#listeners.set(event, bucket);
    }

    // Aggiunge il listener al Set.
    bucket.add(listener);

    // Restituisce una closure che ricorda `bucket`, `event` e `listener`.
    // Chiamandola si rimuove il listener senza dover passare di nuovo riferimenti.
    return () => {
      bucket.delete(listener);

      // Se il Set rimane vuoto, elimina anche la chiave dalla Map per liberare
      // memoria e non accumulare voci morte nel tempo.
      if (bucket.size === 0) {
        this.#listeners.delete(event);
      }
    };
  }

  /**
   * Registra un listener che verrà eseguito UNA SOLA VOLTA, per poi
   * disiscriversi automaticamente.
   *
   * @param {string} event - Nome dell'evento.
   * @param {(payload: any) => void | Promise<void>} listener - Funzione da eseguire una volta.
   * @returns {() => void} Funzione di disiscrizione manuale (nel caso si voglia
   *   annullare l'ascolto prima ancora che l'evento venga emesso).
   */
  once(event, listener) {
    // Inizializziamo `off` con una funzione vuota così la closure interna può
    // fare riferimento alla variabile prima che `this.on(...)` abbia finito.
    let off = () => {};

    off = this.on(event, (payload) => {
      // Disiscrive PRIMA di invocare il listener: se `listener(payload)` emette
      // nuovamente lo stesso evento (emit rientrante), questo listener non
      // rischia di essere richiamato una seconda volta in ricorsione.
      off();
      return listener(payload);
    });

    return off;
  }

  /**
   * Emette un evento notificando tutti i listener iscritti con il `payload` dato.
   *
   * Nota sulle prestazioni e sicurezza:
   * - Non crea array temporanei: itera direttamente sul `Set`.
   * - Isola ogni listener in un blocco `try/catch` indipendente.
   * - Intercetta anche i rifiuti di listener `async` (o di qualsiasi oggetto
   *   "thenable" con metodo `.then`).
   *
   * @param {string} event - Nome dell'evento da emettere.
   * @param {any} payload - Dati associati all'evento.
   */
  emit(event, payload) {
    const bucket = this.#listeners.get(event);

    // Uscita rapida: se nessuno sta ascoltando questo evento, non fa nulla.
    if (!bucket) return;

    for (const listener of bucket) {
      try {
        const result = listener(payload);

        // Controllo "duck typing" per capire se il listener ha restituito una
        // Promise (o un oggetto thenable): verifichiamo che `result` sia truthy
        // e abbia una funzione `.then`.
        if (result && typeof result.then === 'function') {
          // Avvolgere con `Promise.resolve(result)` normalizza qualsiasi thenable
          // in una Promise nativa, così possiamo agganciare `.catch(...)` in modo
          // sicuro ed evitare `UnhandledPromiseRejection` che farebbero terminare
          // il processo Node.js.
          Promise.resolve(result).catch((error) => {
            this.#onListenerError(event, error);
          });
        }
      } catch (error) {
        // Cattura eventuali errori sincroni (`throw`) senza interrompere il ciclo:
        // tutti gli altri listener nel `bucket` continueranno a ricevere l'evento.
        this.#onListenerError(event, error);
      }
    }
  }

  /**
   * Restituisce il numero di listener attualmente registrati per un evento.
   *
   * @param {string} event - Nome dell'evento.
   * @returns {number} Numero di listener attivi (0 se l'evento non ha iscritti).
   */
  listenerCount(event) {
    // Optional chaining (`?.`): se `get(event)` è `undefined`, valuta `undefined`
    // senza lanciare errori, e `?? 0` converte il risultato in `0`.
    return this.#listeners.get(event)?.size ?? 0;
  }

  /**
   * Rimuove tutti i listener di tutti gli eventi (utile in fase di shutdown
   * o nei test per ripulire lo stato del bus).
   */
  clear() {
    this.#listeners.clear();
  }
}

/*
 * ============================================================================
 * ESEMPIO D'USO RAPIDO
 * ============================================================================
 *
 * const bus = new TypedEventBus();
 *
 * // Iscrizione persistente
 * const unsubscribe = bus.on('message', (payload) => {
 *   console.log('Ricevuto:', payload);
 * });
 *
 * // Iscrizione singola (si rimuove automaticamente al primo evento)
 * bus.once('ready', () => {
 *   console.log('Sistema pronto!');
 * });
 *
 * bus.emit('ready', undefined);
 * bus.emit('message', { text: 'Ciao!' });
 *
 * // Pulizia del listener quando non serve più
 * unsubscribe();
 */
