import { Moon, Sun } from "lucide-preact";
import { StreakFlame } from "./StreakFlame";

interface HeaderProps {
  title: string;
  theme: "light" | "dark";
  streak: number;
  onToggleTheme: () => void;
}

export const Header = ({ title, theme, streak, onToggleTheme }: HeaderProps) => (
  <header class="app-header">
    <h1 class="brand" aria-live="polite">
      <span>{title}</span>
    </h1>
    <div class="app-header__actions">
      <button class="theme-toggle" type="button" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title={theme === "dark" ? "Light theme" : "Dark theme"} onClick={onToggleTheme}>
        {theme === "dark" ? <Sun aria-hidden="true" size={20} /> : <Moon aria-hidden="true" size={20} />}
      </button>
      {streak > 0 && <div class="header-streak" aria-label={`${streak} day streak`}><span>{streak}</span><StreakFlame /></div>}
    </div>
  </header>
);
