import {Bot, LineChart, Settings, Wallet} from 'lucide-react';
import React from 'react';
import type {AppRoute} from './Header.tsx';

interface MobileNavProps {
  currentRoute: string;
  onNavigate: (route: AppRoute) => void;
}

const TABS: Array<{route: AppRoute; label: string; icon: React.ComponentType<{className?: string}>}> = [
  {route: '/', label: 'نرخ‌ها', icon: Wallet},
  {route: '/charts', label: 'نمودار', icon: LineChart},
  {route: '/assistant', label: 'دستیار', icon: Bot},
  {route: '/admin', label: 'مدیریت', icon: Settings},
];

export const MobileNav: React.FC<MobileNavProps> = ({currentRoute, onNavigate}) => {
  return (
    <nav
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 glass-header border-t border-b-0 border-[var(--nn-line)]"
      aria-label="ناوبری موبایل"
    >
      <div className="grid grid-cols-4 h-14">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = currentRoute === tab.route;
          return (
            <button
              key={tab.route}
              type="button"
              onClick={() => onNavigate(tab.route)}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                active
                  ? 'text-[#c9580e] dark:text-[#ffd6aa] font-semibold'
                  : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
