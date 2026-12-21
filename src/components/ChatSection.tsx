import { ArrowUp, ImagePlus, X } from "lucide-preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { createMeal, formatAmount, getCalories, suggestMealKind, type Meal } from "../scripts/nutrition";
import { prepareImage } from "../scripts/prepareImage";

import { useChatHistory, combineInput, type ChatInput, type Estimate, type Turn } from "../scripts/chatHistory";
const estimateCacheKey = "nutriday-estimates-usda-2021-2023-v1";

async function estimateKey({ message, images }: ChatInput) {
  const input = new TextEncoder().encode(JSON.stringify([message.trim(), [...new Set(images)].sort()]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readEstimateCache(): [string, Estimate][] {
  try {
    const cache = JSON.parse(localStorage.getItem(estimateCacheKey) ?? "[]");
    if (Array.isArray(cache)) return cache;
  } catch { /* The estimate remains available when storage is blocked. */ }
  return [];
}

export const ChatSection = ({ active, onSaveMeal }: { active: boolean; onSaveMeal: (meal: Meal) => void }) => {
  const { turns, setTurns, ready, historyError, clarification } = useChatHistory();
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState("");
  const messageInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const opened = useRef(false);
  const restoredCount = useRef(0);

  useEffect(() => () => request.current?.abort(), []);
  if (!active || !opened.current) restoredCount.current = turns.length;

  useLayoutEffect(() => {
    const log = messages.current;
    const opening = !opened.current;
    opened.current = active && ready;
    if (!opened.current || !log || !turns.length) return;
    if (!opening) {
      log.scrollTop = log.scrollHeight;
      return;
    }
    const bottom = () => log.scrollTo({ top: log.scrollHeight, behavior: "instant" });
    bottom();
    const photos = Array.from(log.querySelectorAll("img")).filter(photo => !photo.complete);
    photos.forEach(photo => photo.addEventListener("load", bottom, { once: true }));
    return () => photos.forEach(photo => photo.removeEventListener("load", bottom));
  }, [active, ready, turns.length, busy]);

  async function send(retryIndex?: number) {
    const previous = retryIndex === undefined ? null : turns[retryIndex];
    const draft = previous ? { message: previous.message, images: previous.images } : { message: message.trim(), images };
    if (!ready || request.current || attaching) return;
    if (!draft.message && !draft.images.length) {
      setError("Describe a meal or attach a photo.");
      messageInput.current?.focus();
      return;
    }
    const input = combineInput(draft, clarification.current);
    const controller = new AbortController();
    const position = retryIndex ?? turns.length;
    const pending: Turn = { key: previous?.key ?? [Date.now(), crypto.randomUUID()], ...draft, reply: "", meal: null, saved: false, pending: true };
    const finish = (change: Partial<Turn>) => setTurns((current) =>
      current.map((turn, index) => index === position ? { ...turn, ...change, pending: false } : turn));

    request.current = controller;
    setBusy(true);
    setError("");
    setTurns((current) => retryIndex === undefined
      ? [...current, pending]
      : current.map((turn, index) => index === position ? pending : turn));
    if (retryIndex === undefined) {
      setMessage("");
      setImages([]);
    }

    try {
      const key = await estimateKey(input).catch(() => null);
      if (controller.signal.aborted) return;
      const cache = key ? readEstimateCache() : [];
      const cached = cache.find((entry) => Array.isArray(entry) && entry[0] === key)?.[1];
      let result = cached;
      if (!result) {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
          signal: controller.signal,
        });
        result = await response.json().catch(() => null);
        if (!response.ok) {
          const failure = result as { error?: string } | undefined;
          throw new Error(failure?.error ?? "Meal chat is unavailable. Try again.");
        }
      }
      if (typeof result?.reply !== "string" || !("meal" in result)) throw new Error("The estimate could not be read. Try again.");
      const meal = result.meal === null ? null : createMeal(result.meal ?? {});
      if (result.meal !== null && !meal) throw new Error("The estimate could not be read. Try again.");
      if (meal) meal.type = suggestMealKind(input.message, meal, result.kind, new Date().getHours());
      const estimate = { kind: result.kind, reply: result.reply, meal, source: result.source };
      if (meal && key && !cached) {
        try {
          localStorage.setItem(estimateCacheKey, JSON.stringify([[key, estimate], ...cache].slice(0, 30)));
        } catch { /* Storage is optional. */ }
      }
      finish(estimate);
      clarification.current = meal ? null : input;
    } catch (failure) {
      if (!controller.signal.aborted) finish({ error: failure instanceof Error ? failure.message : "Try again." });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function save(meal: Meal, index: number) {
    try {
      // A text clarification can refer to photos sent several messages earlier.
      let photos = turns[index].images;
      for (let i = index - 1; !photos.length && i >= 0; i--) {
        if (turns[i].meal) break;
        if (!turns[i].error) photos = turns[i].images;
      }
      onSaveMeal({ ...meal, images: photos });
      setTurns((current) => current.map((turn) => turn.meal?.id === meal.id ? { ...turn, saved: true } : turn));
      setError("");
    } catch {
      setError("Couldn't save this meal. Check that browser storage is available and try again.");
    }
  }

  return (
    <section class="chat-screen" aria-label="Meal tracking chat">
      <div ref={messages} class="chat-screen__messages" tabIndex={0} role="log" aria-label="Meal chat messages">
        <article class="chat-answer">
          <p>Describe what you ate or attach up to two photos. Include amounts if you know them.</p>
        </article>
        {turns.map((turn, index) => <div class={index < restoredCount.current ? "chat-turn chat-turn--restored" : "chat-turn"} key={turn.key[1]}>
          {turn.images.length > 0 && <div class="chat-sent-photos">
            {turn.images.map((photo, index) => <img key={index} class="chat-photo" src={photo} alt={`Meal photo ${index + 1}`} />)}
          </div>}
          {turn.message && <div class="chat-message"><p>{turn.message}</p></div>}
          <article class="chat-answer">
            {turn.pending && <p class="chat-loading" role="status"><span aria-hidden="true" /> Analyzing meal…</p>}
            {turn.error && <>
              <p role="alert">{turn.error}</p>
              {index === turns.length - 1 && <button class="chat-log-meal" type="button" disabled={busy || attaching} onClick={() => void send(index)}>Retry</button>}
            </>}
            {!turn.pending && !turn.error && <div class="chat-result">
            {!turn.meal && <p>{turn.reply}</p>}
            {turn.meal && <>
              <p>{turn.meal.description}</p>
              {turn.reply && <p class="chat-result__note">{turn.reply}</p>}
              <div class="chat-message__estimate">
                <strong>≈ {formatAmount(getCalories(turn.meal))} kcal</strong>
                <ul class="chat-macros">
                  <li>{formatAmount(turn.meal.protein)} g protein</li>
                  <li>{formatAmount(turn.meal.carbs)} g carbs</li>
                  <li>{formatAmount(turn.meal.fat)} g fat</li>
                </ul>
              </div>
              {turn.source && <p class="chat-result__note">{turn.source === "usda" ? "Nutrition data from USDA FoodData Central" : "Nutrition data from the label"}</p>}
              <button class="chat-log-meal" type="button" disabled={turn.saved} onClick={() => turn.meal && save(turn.meal, index)}>
                {turn.saved ? "Logged" : `Log as ${turn.meal.type.toLowerCase()} today`}
              </button>
            </>}
            </div>}
          </article>
        </div>)}
      </div>
      {images.length > 0 && <div class="chat-attachments">{images.map((photo, index) => <div class="chat-attachment" key={index}>
        <img class="chat-photo" src={photo} alt={`Photo ${index + 1} ready to send`} />
        <button class="chat-composer__add" type="button" aria-label={`Remove photo ${index + 1}`} disabled={busy || attaching} onClick={() => setImages((current) => current.filter((_, position) => index !== position))}><X aria-hidden="true" size={20} /></button>
      </div>)}</div>}
      {attaching && <p role="status">Preparing photo…</p>}
      {historyError && <p role="alert">{historyError}</p>}
      {error && <p role="alert">{error}</p>}
      <form class="chat-composer" aria-label="Submit a meal for estimation" action="/api/chat" method="post" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <input ref={photoInput} name="images" type="file" accept="image/*" multiple hidden onChange={async ({ currentTarget }) => {
          const files = Array.from(currentTarget.files ?? []);
          currentTarget.value = "";
          if (!files.length) return;
          if (images.length + files.length > 2) {
            setError("Attach up to two meal photos.");
            return;
          }
          setAttaching(true);
          setError("");
          try {
            const photos = await Promise.all(files.map(prepareImage));
            setImages((current) => [...current, ...photos]);
          } catch {
            setError("Couldn't read that photo. Try a smaller JPEG or PNG.");
          } finally {
            setAttaching(false);
          }
        }} />
        <button class="chat-composer__add" type="button" aria-label="Attach meal photos" disabled={busy || attaching || images.length === 2} onClick={() => photoInput.current?.click()}><ImagePlus aria-hidden="true" size={19} /></button>
        <label class="sr-only" for="chat-message">Describe your meal</label>
        <input ref={messageInput} id="chat-message" name="message" type="text" enterKeyHint="send" value={message} maxLength={2000} readOnly={busy}
          onKeyDown={(event) => { if (event.key === "Enter" && event.isComposing) event.preventDefault(); }}
          onInput={(event) => { setMessage(event.currentTarget.value); setError(""); }} placeholder="Describe your meal…" />
        <button class="chat-composer__send" type="submit" aria-label="Send meal" disabled={!ready || busy || attaching}><ArrowUp aria-hidden="true" size={18} strokeWidth={2.5} /></button>
      </form>
    </section>
  );
};
