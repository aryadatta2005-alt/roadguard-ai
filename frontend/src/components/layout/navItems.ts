import type { LucideIcon } from 'lucide-react';
import {
  Camera,
  FileBarChart2,
  History,
  LayoutDashboard,
  MapPin,
  Radar,
  ScanSearch,
  Settings,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  pageTitle: string;
  icon: LucideIcon;
  phaseBadge?: string;
}

export const NAV_ITEMS: NavItem[] = [
  {
    path: '/',
    label: 'Overview',
    pageTitle: 'Overview Dashboard',
    icon: LayoutDashboard,
  },
  {
    path: '/drive',
    label: 'Drive Mode',
    pageTitle: 'Drive Mode',
    icon: Radar,
    phaseBadge: 'Live',
  },
  {
    path: '/inspect',
    label: 'New Inspection',
    pageTitle: 'New Inspection',
    icon: Camera,
  },
  {
    path: '/results',
    label: 'Analysis Results',
    pageTitle: 'AI Analysis Results',
    icon: ScanSearch,
  },
  {
    path: '/history',
    label: 'Inspection History',
    pageTitle: 'Inspection History',
    icon: History,
  },
  {
    path: '/map',
    label: 'Damage Map',
    pageTitle: 'Damage Map',
    icon: MapPin,
  },
  {
    path: '/reports',
    label: 'Reports',
    pageTitle: 'Inspection Reports',
    icon: FileBarChart2,
  },
  {
    path: '/settings',
    label: 'Settings',
    pageTitle: 'System Settings',
    icon: Settings,
  },
];
