import { ArrowUp, ImagePlus, X } from "lucide-preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { createMeal, formatAmount, getCalories, type Meal } from "../scripts/nutrition";
import { prepareImage } from "../scripts/prepareImage";

type ChatInput = { message: string; images: string[] };
type Turn = ChatInput & { reply: string; meal: Meal | null; saved: boolean };

export const ChatSection = ({ onSaveMeal }: { onSaveMeal: (meal: Meal) => void }) => {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState("");
  const messageInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const clarification = useRef<ChatInput | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (turns.length && messages.current) messages.current.scrollTop = messages.current.scrollHeight;
  }, [turns.length]);

  async function send() {
    const draft = { message: message.trim(), images };
    if (request.current || attaching) return;
    if (!draft.message && !draft.images.length) {
      setError("Describe a meal or attach a photo.");
      messageInput.current?.focus();
      return;
    }
    const prior = draft.images.length ? null : clarification.current;
    const input = {
      message: [prior?.message.slice(-1900), draft.message].filter(Boolean).join("\n"),
      images: draft.images.length ? draft.images : prior?.images ?? [],
    };
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Meal chat is unavailable. Try again.");
      if (typeof result?.reply !== "string" || !("meal" in result)) throw new Error("The estimate could not be read. Try again.");
      const meal = result.meal === null ? null : createMeal(result.meal ?? {});
      if (result.meal !== null && !meal) throw new Error("The estimate could not be read. Try again.");
      setTurns((current) => [...current, { ...draft, reply: result.reply, meal, saved: false }]);
      clarification.current = meal ? null : input;
      setMessage("");
      setImages([]);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function save(meal: Meal) {
    try {
      onSaveMeal(meal);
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
        {turns.map((turn, index) => <div class="chat-turn" key={index}>
          {turn.images.length > 0 && <div class="chat-sent-photos">
            {turn.images.map((photo, index) => <img key={index} class="chat-photo" src={photo} alt={`Meal photo ${index + 1}`} />)}
          </div>}
          {turn.message && <div class="chat-message"><p>{turn.message}</p></div>}
          <article class="chat-answer">
            {!turn.meal && <p>{turn.reply}</p>}
            {turn.meal && <>
              <p>{turn.meal.description}</p>
              <div class="chat-message__estimate">
                <strong>≈ {formatAmount(getCalories(turn.meal))} kcal</strong>
                <ul class="chat-macros">
                  <li>{formatAmount(turn.meal.protein)} g protein</li>
                  <li>{formatAmount(turn.meal.carbs)} g carbs</li>
                  <li>{formatAmount(turn.meal.fat)} g fat</li>
                </ul>
              </div>
              <button class="chat-log-meal" type="button" disabled={turn.saved} onClick={() => turn.meal && save(turn.meal)}>
                {turn.saved ? "Added to today" : `Log as ${turn.meal.type.toLowerCase()} today`}
              </button>
            </>}
          </article>
        </div>)}
      </div>
      {images.length > 0 && <div class="chat-attachments">{images.map((photo, index) => <div class="chat-attachment" key={index}>
        <img class="chat-photo" src={photo} alt={`Photo ${index + 1} ready to send`} />
        <button class="chat-composer__add" type="button" aria-label={`Remove photo ${index + 1}`} disabled={busy || attaching} onClick={() => setImages((current) => current.filter((_, position) => index !== position))}><X aria-hidden="true" size={20} /></button>
      </div>)}</div>}
      {(busy || attaching) && <p role="status">{busy ? "Estimating meal…" : "Preparing photo…"}</p>}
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
        <button class="chat-composer__send" type="submit" aria-label="Send meal" disabled={busy || attaching}><ArrowUp aria-hidden="true" size={18} strokeWidth={2.5} /></button>
      </form>
    </section>
  );
};
