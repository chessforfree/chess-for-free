import { BarChart3, Home, List, Microscope, Settings } from 'lucide-react';

export type NavTab = 'home' | 'games' | 'analyse' | 'insights' | 'settings';

interface BottomBarProps {
  readonly activeTab: NavTab;
  readonly onSelectTab: (tab: NavTab) => void;
}

const TABS: ReadonlyArray<{
  readonly id: NavTab;
  readonly label: string;
  readonly Icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'games', label: 'Games', Icon: List },
  { id: 'analyse', label: 'Analyse', Icon: Microscope },
  { id: 'insights', label: 'Insights', Icon: BarChart3 },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

export function BottomBar({ activeTab, onSelectTab }: BottomBarProps) {
  return (
    <nav className="bottom-bar" aria-label="Primary navigation">
      {TABS.map(({ id, label, Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            className={`bottom-tab${isActive ? ' active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelectTab(id)}
          >
            <Icon size={20} strokeWidth={2} />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
