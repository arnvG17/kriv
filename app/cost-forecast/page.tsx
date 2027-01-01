import type { Metadata } from 'next';
import { CostDashboard } from '../../components/cost-dashboard';
import './cost-forecast.css';

export const metadata: Metadata = { title: 'Infrastructure forecast — Kriv', description: 'Interactive cost forecast for the Kriv technology stack.' };

export default function CostForecastPage() {
  return <CostDashboard/>;
}
