import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { isMeal, isMealImages, loadMeals, type Meal } from "./nutrition";

export type ChatInput = { message: string; images: string[] };
export type Estimate = { kind?: unknown; reply: string; meal: Meal | null; source?: "usda" | "label" };
export type Turn = ChatInput & Estimate & { key: [number, string]; saved: boolean; pending?: boolean; error?: string };

export function combineInput(draft: ChatInput, prior: ChatInput | null): ChatInput {
  if (draft.images.length || !prior) return { message: draft.message, images: draft.images };
  return { message: [prior.message.slice(-1900), draft.message].filter(Boolean).join("\n"), images: prior.images };
}

export function useChatHistory() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [ready, setReady] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const clarification = useRef<ChatInput | null>(null);
  const database = useRef<IDBDatabase | null>(null);
  const previous = useRef<Turn[]>([]);

  useLayoutEffect(() => {
    let closed = false;
    function unavailable() {
      setHistoryError("Chat history is unavailable. New messages may not be saved.");
      setReady(true);
    }
    try {
      const open = indexedDB.open("nutriday-chat", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("turns", { keyPath: "key" });
      open.onerror = unavailable;
      open.onsuccess = () => {
        if (closed) return open.result.close();
        database.current = open.result;
        const read = open.result.transaction("turns").objectStore("turns").getAll();
        read.onerror = unavailable;
        read.onsuccess = () => {
          if (closed) return;
          const restored: Turn[] = read.result.filter(t => t && Array.isArray(t.key) &&
            typeof t.message === "string" && isMealImages(t.images) && typeof t.reply === "string" &&
            (t.meal === null || isMeal(t.meal)) && (!t.error || typeof t.error === "string"));
          const logged = new Set(loadMeals().map(meal => meal.id));
          for (const turn of restored) {
            if (turn.meal && logged.has(turn.meal.id)) turn.saved = true;
            if (turn.pending) {
              turn.pending = false;
              turn.error = "Analysis was interrupted. Retry to finish.";
            }
            if (!turn.error) clarification.current = turn.meal ? null : combineInput(turn, clarification.current);
          }
          previous.current = restored;
          setTurns(restored);
          setReady(true);
        };
      };
    } catch { unavailable(); }
    return () => {
      closed = true;
      database.current?.close();
    };
  }, []);

  useLayoutEffect(() => {
    const db = database.current;
    if (!db || turns === previous.current) return;
    const failed = () => setHistoryError("Couldn't save chat history. Check device storage.");
    try {
      const transaction = db.transaction("turns", "readwrite");
      transaction.onabort = failed;
      const store = transaction.objectStore("turns");
      turns.forEach((turn, index) => {
        if (turn !== previous.current[index]) store.put(turn);
      });
      transaction.commit?.();
      previous.current = turns;
    } catch { failed(); }
  }, [turns]);

  return { turns, setTurns, ready, historyError, clarification };
}
