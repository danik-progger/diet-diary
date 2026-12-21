import { Avocado, Carrot, Drumstick, Zap } from "lucide-preact";
import { formatAmount, getCalories, type Meal } from "../scripts/nutrition";

type CoverProps = {
  meal: Omit<Meal, "id"> | null;
  titleInput?: (title: string) => import("preact").JSX.Element;
  input?: (name: "protein" | "fat" | "carbs") => import("preact").JSX.Element;
};

export function MealStats({ meal, input }: CoverProps) {
  return <div class="cover-stats">
    <span><Zap color="var(--action-purple)" aria-label="Calories" />{meal ? formatAmount(getCalories(meal)) : "0"}</span>
    <span><Drumstick aria-label="Protein in grams" color="#ff658e" />{input ? input("protein") : meal && formatAmount(meal.protein)}</span>
    <span><Avocado aria-label="Fat in grams" color="#ffab33" />{input ? input("fat") : meal && formatAmount(meal.fat)}</span>
    <span><Carrot aria-label="Carbs in grams" color="#49d7c2" />{input ? input("carbs") : meal && formatAmount(meal.carbs)}</span>
  </div>;
}

export function MealCover({ meal, input, titleInput }: CoverProps) {
  const name = (meal?.description || "").trim()
    .replace(/^.*?\b(?:consisting of|consists of|included|featuring)\s+/i, "")
    .replace(/^(?:I\s+)?(?:ate|had)\s+|^\d+(?:\.\d+)?\s*(?:g|ml|oz)\s+(?:of\s+)?/i, "")
    .replace(/^grilled\s+/i, "")
    .split(/[,;(.]|\s+with\s+/i)[0].trim().split(/\s+/).slice(0, 3).join(" ");
  const title = meal?.title?.trim() || name.charAt(0).toUpperCase() + name.slice(1);
  return <div class="meal-cover">
    {meal?.images?.[0] && <img src={meal?.images[0]} alt="" />}
    <div>
      {titleInput ? titleInput(title) : <b>{title || "Your meal"}</b>}
      <MealStats meal={meal} input={input} />
    </div>
  </div>;
}
