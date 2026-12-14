export const categories = ['All editors', 'Short-form', 'YouTube', 'Brand & ads', 'Weddings', 'Podcasts', 'Motion graphics'] as const;

export type Editor = {
  id: string;
  name: string;
  initials: string;
  city: string;
  category: string;
  languages: readonly string[];
  rate: number;
  rating?: string;
  reviews?: number;
  portfolio: string;
  portfolioUrl?: string;
  cover: number;
  color: string;
  about: string;
};
export const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
