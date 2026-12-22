import { useEffect, useRef, useState } from "preact/hooks";
import "./App.css";
import "./dashboard.css";
import {
  formatDayLabel,
  getDayKey,
  getDailySummary,
  getLogState,
  loadDailyGoal,
  loadMeals,
  saveDailyGoal,
  saveMeals,
  shiftDayKey,
  type Meal,
  type MealKind,
} from "./scripts/nutrition";
import { ChartsSection } from "./components/ChartsSection";
import { AddMealModal } from "./components/AddMealModal";
import { MealsList } from "./components/MealsList";
import { SettingsModal } from "./components/SettingsModal";
import { Crown, Zap } from "lucide-preact";

function App() {
  useEffect(() => {
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!theme) return;
    const observer = new MutationObserver(() => {
      theme.content = getComputedStyle(document.documentElement).getPropertyValue("--edge-color").trim() || "#ffffff";
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, []);

  const [todayDayKey, setTodayDayKey] = useState(getDayKey);
  const [mealDayKey, setMealDayKey] = useState(todayDayKey);
  const [dayDirection, setDayDirection] = useState<"older" | "newer">("newer");
  const [hasChangedDay, setHasChangedDay] = useState(false);
  const [meals, setMeals] = useState<Meal[]>(() => loadMeals(mealDayKey));
  const [dailyGoal, setDailyGoal] = useState(loadDailyGoal);
  const [editingMeal, setEditingMeal] = useState<Meal | null | undefined>();
  const [addingKind, setAddingKind] = useState<MealKind | undefined>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const settingsDialogRef = useRef<HTMLDialogElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const wheelGesture = useRef({ deltaX: 0, lastAt: 0, handled: false });
  const summary = getDailySummary(meals, dailyGoal);
  const logState = getLogState(mealDayKey, meals, todayDayKey);
  const dayTitle = mealDayKey === todayDayKey ? "Today" : formatDayLabel(mealDayKey);
  useEffect(() => {
    saveMeals(meals, mealDayKey);
  }, [meals, mealDayKey]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const nextDayKey = getDayKey();
      if (editingMeal !== undefined || nextDayKey === todayDayKey) return;
      setTodayDayKey(nextDayKey);
      if (mealDayKey === todayDayKey) selectDay(nextDayKey, "newer");
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, [mealDayKey, todayDayKey, editingMeal]);

  useEffect(() => {
    saveDailyGoal(dailyGoal);
  }, [dailyGoal]);

  useEffect(() => {
    if (editingMeal !== undefined && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [editingMeal]);

  function openMealDialog(meal?: Meal, kind?: MealKind) {
    setAddingKind(kind);
    setEditingMeal(meal ?? null);
  }

  function selectDay(dayKey: string, direction: "older" | "newer") {
    setHasChangedDay(true);
    setDayDirection(direction);
    setMealDayKey(dayKey);
    setMeals(loadMeals(dayKey));
  }

  function changeDay(amount: number) {
    const nextDayKey = shiftDayKey(mealDayKey, amount);
    if (nextDayKey <= todayDayKey) {
      selectDay(nextDayKey, amount < 0 ? "older" : "newer");
    }
  }

  function saveMeal(meal: Meal) {
    const next = editingMeal
      ? meals.map(entry => entry.id === editingMeal.id ? { ...meal, id: entry.id } : entry)
      : [...meals, meal];
    saveMeals(next, mealDayKey);
    setMeals(next);
  }

  function deleteMeal() {
    if (!editingMeal) return;
    setMeals((currentMeals) => currentMeals.filter((meal) => meal.id !== editingMeal.id));
    dialogRef.current?.close();
  }

  return (
    <div class="app-shell">
      <div class="status-bar" aria-hidden="true" />
      <main
        id="section-content"
        class="day-view diary"
        tabIndex={0}
        aria-label={`Meals for ${dayTitle}. Swipe or use Left and Right Arrow keys to change the day.`}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            changeDay(-1);
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            changeDay(1);
          }
        }}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          swipeStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = swipeStart.current;
          const end = event.changedTouches[0];
          swipeStart.current = null;
          if (!start || !end) return;
          const deltaX = end.clientX - start.x;
          const deltaY = end.clientY - start.y;
          if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
          changeDay(deltaX < 0 ? -1 : 1);
        }}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
          event.preventDefault();
          const gesture = wheelGesture.current;
          const now = performance.now();
          if (now - gesture.lastAt > 180) {
            gesture.deltaX = 0;
            gesture.handled = false;
          }
          gesture.lastAt = now;
          if (gesture.handled) return;
          gesture.deltaX += event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerWidth : 1);
          if (Math.abs(gesture.deltaX) < 48) return;
          gesture.handled = true;
          changeDay(gesture.deltaX < 0 ? -1 : 1);
        }}
      >
        <div key={mealDayKey} class={`diary-day${hasChangedDay ? ` day-view__content--${dayDirection}` : ""}`}>
          <header class="diary-top">
            <span role="img" aria-label={`${logState.streak} day streak`}><Crown aria-hidden="true" size={21}/>{logState.streak}</span>
            <h1>{dayTitle}</h1>
            <button aria-label="Daily limits" onClick={() => settingsDialogRef.current?.showModal()}><Zap size={19} strokeWidth={2.8}/></button>
          </header>
          <ChartsSection summary={summary} showNumbers />
          <MealsList openMealDialog={openMealDialog} meals={meals}/>
        </div>
      </main>
      {editingMeal !== undefined && <AddMealModal
        ref={dialogRef}
        meal={editingMeal ?? null}
        defaultKind={addingKind}
        onSave={saveMeal}
        onDelete={deleteMeal}
        onClose={() => setEditingMeal(undefined)}
      />}
      <SettingsModal ref={settingsDialogRef} dailyGoal={dailyGoal} onSave={setDailyGoal} />
    </div>
  );
}

export default App;
