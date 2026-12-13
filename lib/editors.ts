export const categories = ['All editors', 'Short-form', 'YouTube', 'Brand & ads', 'Weddings', 'Podcasts', 'Motion graphics'] as const;

export const editors = [
  { id: 'aarav', name: 'Aarav Mehta', initials: 'AM', city: 'Mumbai', category: 'Short-form', languages: ['Hindi', 'English'], rate: 2500, rating: '4.9', reviews: 28, portfolio: 'Western Ghats', cover: 0, color: 'sand', about: 'Fast, story-driven reels and shorts for creators and outdoor brands.' },
  { id: 'riya', name: 'Riya Nair', initials: 'RN', city: 'Bengaluru', category: 'YouTube', languages: ['English', 'Malayalam'], rate: 3800, rating: '5.0', reviews: 19, portfolio: 'After Hours', cover: 1, color: 'lilac', about: 'Long-form YouTube editing with a focus on pace, sound design, and a strong opening.' },
  { id: 'kabir', name: 'Kabir Singh', initials: 'KS', city: 'Delhi NCR', category: 'Brand & ads', languages: ['Hindi', 'Punjabi'], rate: 4500, rating: '4.9', reviews: 34, portfolio: 'Summer Press', cover: 2, color: 'peach', about: 'Product launches and paid social cuts for independent brands.' },
  { id: 'ananya', name: 'Ananya Rao', initials: 'AR', city: 'Hyderabad', category: 'Weddings', languages: ['Telugu', 'English'], rate: 5500, rating: '4.9', reviews: 22, portfolio: 'Under the Lights', cover: 3, color: 'peach', about: 'Warm, candid wedding films and highlight reels that follow the day as it happened.' },
  { id: 'neel', name: 'Neel Shah', initials: 'NS', city: 'Ahmedabad', category: 'Podcasts', languages: ['Gujarati', 'Hindi'], rate: 3000, rating: '4.8', reviews: 16, portfolio: 'On the Record', cover: 4, color: 'lilac', about: 'Multicam podcast edits, social clips, captions, and dialogue cleanup.' },
  { id: 'ishita', name: 'Ishita Bose', initials: 'IB', city: 'Kolkata', category: 'Motion graphics', languages: ['Bengali', 'English'], rate: 4200, rating: '5.0', reviews: 12, portfolio: 'Street Study', cover: 5, color: 'sand', about: 'Motion-led edits, kinetic titles, and short music-driven campaigns.' },
] as const;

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
export const cities = [...new Set(editors.map(editor => editor.city))].sort();
export const languages = [...new Set(editors.flatMap(editor => editor.languages))].sort();
export const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
