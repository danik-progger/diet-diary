import { Plus } from "lucide-preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { formatAmount, getCalories, type Meal } from "../scripts/nutrition";
import { MealCover } from "./MealCover";

interface MealsListProps {
  openMealDialog: (meal?: Meal) => void;
  meals: Meal[];
}

export function MealsList({ openMealDialog, meals }: MealsListProps) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current!.closest("main")!.scrollTop = 0;
  }, []);
  useLayoutEffect(() => {
    const stack = list.current!;
    const viewport = stack.closest("main")!;
    const cards = Array.from(stack.querySelectorAll("button"));
    if (!cards.length) return;
    let step = 0;
    let revealDistance = 1;
    function layout() {
      const offset = Math.max(0, viewport.scrollTop) / revealDistance;
      cards.forEach((card, index) => {
        const depth = Math.max(0, index - offset);
        const peek = Math.min(depth, 2);
        card.style.transform = `translateY(${peek * 14 - depth * step}px) scaleX(${1 - peek * .085})`;
        card.style.setProperty("--reveal", String(1 - Math.min(1, depth) * (index > 1 ? .94 : .84)));
      });
    }
    function fit() {
      const height = Math.max(210, viewport.clientHeight - stack.offsetTop - 60);
      stack.style.setProperty("--meal-height", height + "px");
      step = height + 8;
      // Leave room for the last card to settle before scrolling stops.
      const travel = viewport.scrollHeight - viewport.clientHeight;
      revealDistance = Math.max(1, Math.min(step - 14, (travel - 24) / Math.max(1, cards.length - 1)));
      layout();
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    observer.observe(viewport.querySelector(".nutrition-charts")!);
    viewport.addEventListener("scroll", layout);
    return () => { observer.disconnect(); viewport.removeEventListener("scroll", layout); };
  }, [meals]);

  return <section aria-label="Meals">
    <div class="meal-types__heading">
      <h2>Meals</h2>
      <button aria-label="Add meal" aria-haspopup="dialog" onClick={() => openMealDialog()}><Plus /></button>
    </div>
    <div class="diary-stack" ref={list}>
      {[...meals].reverse().map((meal, index) =>
        <button key={meal.id} style={{zIndex: meals.length - index}} aria-haspopup="dialog"
          aria-label={`Edit ${meal.title || meal.description || "meal"}, ${formatAmount(getCalories(meal))} calories`}
          onClick={() => openMealDialog(meal)}>
          <MealCover meal={meal} />
        </button>)}
    </div>
  </section>;
}
