import { MealCover } from "./MealCover";
import { ImagePlus, WandSparkles, X } from "lucide-preact";
import { forwardRef } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { createMeal, suggestMealKind, type Meal, type MealKind } from "../scripts/nutrition";
import { prepareImage } from "../scripts/prepareImage";
import { requestEstimate, reviseMeal } from "../scripts/estimate";

interface AddMealModalProps {
  meal: Meal | null;
  defaultKind?: MealKind;
  onSave: (meal: Meal) => void;
  onDelete: () => void;
  onClose: () => void;
}

const fields = ["protein", "fat", "carbs"] as const;

export const AddMealModal = forwardRef<HTMLDialogElement, AddMealModalProps>(({ meal, defaultKind, onSave, onDelete, onClose }, ref) => {
  const [customTitle, setCustomTitle] = useState<string>();
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<string[]>(meal?.images ?? []);
  const [preview, setPreview] = useState<Meal | null>(meal);
  const [baseline, setBaseline] = useState(meal);
  const [values, setValues] = useState({ protein: String(meal?.protein ?? ""), fat: String(meal?.fat ?? ""), carbs: String(meal?.carbs ?? "") });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const macros = { protein: Number(values.protein), fat: Number(values.fat), carbs: Number(values.carbs) };
  const calories = baseline && fields.every((key) => macros[key] === baseline[key])
    ? baseline.calories : undefined;

  const hasValues = fields.some((key) => values[key]);
  const kind = meal?.type ?? defaultKind ?? suggestMealKind(description, { description, ...macros, calories }, undefined, new Date().getHours());
  const draft = { ...(preview ?? { type: kind, description }), images, title: customTitle?.trim() || preview?.title || meal?.title, ...macros, calories };

  function invalidateEstimate() {
    if (meal || !preview) return;
    setPreview(null);
    setBaseline(null);
    setValues({ protein: "", fat: "", carbs: "" });
  }

  async function attach(files: File[]) {
    if (!files.length) return;
    if (images.length + files.length > 2) return setStatus("Choose up to two photos.");
    setBusy("Preparing…");
    setStatus("");
    try {
      const added = await Promise.all(files.map(prepareImage));
      invalidateEstimate();
      setImages([...images, ...added]);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not attach the photo.");
    } finally {
      setBusy("");
    }
  }

  async function estimate() {
    if (busy || controller.current) return;
    const added = meal ? images.filter(image => !preview?.images?.includes(image)) : images
    if (meal && !description.trim() && !added.length) return setStatus("Describe what changed first.");
    if (!description.trim() && !images.length) return setStatus("Describe your meal or add a photo first.");
    if (images.length > 2) return setStatus("AI can analyze up to two photos.");
    const request = new AbortController();
    controller.current = request;
    setBusy("Analyzing…");
    setStatus("");
    try {
      const { meal: result, reply } = meal
        ? await reviseMeal({ ...draft, id: meal.id }, description.trim(), added, request.signal)
        : await requestEstimate({ message: description.trim(), images }, request.signal);
      if (request.signal.aborted) return;
      if (!result) return setStatus(reply || "Add more detail and try again.");
      if (reply.includes("≈")) setStatus(reply);
      setBaseline(result);
      setPreview({ ...result, type: meal?.type ?? defaultKind ?? result.type, description: result.description || description.trim(), images });
      if (meal) {
        setDescription("");
        if (result.title !== draft.title) setCustomTitle(result.title);
      }
      setValues({ protein: String(result.protein), fat: String(result.fat), carbs: String(result.carbs) });
    } catch (error) {
      if (!request.signal.aborted) setStatus(error instanceof Error ? error.message : "Try again.");
    } finally {
      controller.current = null;
      setBusy("");
    }
  }

  return <dialog ref={ref} class="meal-dialog meal-dialog--entry" aria-label={meal ? "Edit meal" : "New meal"}
    onClose={onClose} onClick={e => { if (e.currentTarget === e.target) e.currentTarget.close(); }}>
    <form id="meal-entry" class="meal-form" aria-busy={!!busy} onSubmit={event => {
      event.preventDefault();
      if (busy || !hasValues) return;
      const entry = createMeal(draft);
      if (!entry) return setStatus("Check your amounts.");
      try {
        onSave(meal ? { ...entry, id: meal.id } : entry);
        event.currentTarget.closest("dialog")?.close();
      } catch {
        setStatus("Couldn’t save the meal. Check available storage and try again.");
      }
    }}>
      <div class="meal-description-field">
        <textarea id="meal-description" aria-label="Description" name="description" maxLength={500} placeholder={meal ? "What changed? e.g. Add 30 g of cheese" : "Describe your meal or add photos…"} value={description}
          disabled={!!busy} onInput={e => { invalidateEstimate(); setDescription(e.currentTarget.value); }} />
        <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={e => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          void attach(files);
        }} />
        <div class="meal-description-field__footer">
          <div class="meal-description-field__attachments">
            {images.length < 2 && <button class="meal-description-field__add-image" type="button" aria-label="Add photos" disabled={!!busy} onClick={() => imageInput.current?.click()}><ImagePlus size={18} /></button>}
            <div class="meal-description-field__images">
              {images.map((image, index) => <span class="meal-description-field__image" key={index}>
                <img src={image} alt={`Meal photo ${index + 1}`} />
                <button type="button" disabled={!!busy} aria-label={`Remove photo ${index + 1}`} onClick={() => { invalidateEstimate(); setImages(images.filter((_, i) => i !== index)); }}><X size={12} /></button>
              </span>)}
            </div>
          </div>
          <button class="meal-description-field__wand" type="button" disabled={!!busy} onClick={estimate} aria-label={busy || "Estimate with AI"}><WandSparkles size={18} aria-hidden="true" /></button>
        </div>
      </div>
      <div class="meal-preview" role="group" aria-label="Meal card preview">
        <MealCover meal={preview || hasValues ? draft : null} titleInput={title =>
          <input class="cover-title" aria-label="Meal name" placeholder="Your meal" maxLength={40}
            value={customTitle ?? title} onInput={e => setCustomTitle(e.currentTarget.value)}
            onBlur={() => { if (!customTitle?.trim()) setCustomTitle(undefined); }} />
        } input={name =>
          <input class="cover-grams" aria-label={name + " in grams"} type="number" min="0" step={meal ? "any" : "1"} inputMode="numeric"
            style={{ width: Math.max(1, values[name].length) + "ch", fontVariantNumeric: "tabular-nums" }}
            placeholder="0" value={values[name]} disabled={!!busy} onFocus={e => e.currentTarget.select()}
            onInput={e => setValues({ ...values, [name]: e.currentTarget.value })} />
        } />
      </div>
      <p class="meal-status" role="status">{status}</p>
    </form>
    <div class="meal-form__actions">
        {meal && <button class="meal-form__delete" disabled={!!busy} type="button" onClick={onDelete}>Delete</button>}
        <button class="meal-form__save" form="meal-entry" disabled={!!busy || !hasValues || (!!meal && !!description.trim())} type="submit">Save</button>
    </div>
  </dialog>;
});
