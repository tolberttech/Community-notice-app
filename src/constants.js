const DAY = 86_400_000;

// `days` is how long a notice stays on the board when it has no date of its own.
export const CATEGORIES = [
  { id: 'emergency', name: 'Emergency', days: 7, hint: 'Fire, flood, missing person, sickness, danger on the road' },
  { id: 'announce', name: 'Announcement', days: 45, hint: 'Community meetings, clean-up day, water or light notices' },
  { id: 'event', name: 'Event', days: 45, hint: 'Programs, football games, weddings, funerals' },
  { id: 'school', name: 'School', days: 60, hint: 'Registration, exams, fees, school closing' },
  { id: 'worship', name: 'Church & Mosque', days: 45, hint: 'Services, prayers, crusades, outreach' },
  { id: 'market', name: 'Market', days: 21, hint: 'Prices, market days, goods for sale' },
  { id: 'jobs', name: 'Jobs', days: 45, hint: 'Vacancies, daily hire, training' },
  { id: 'news', name: 'News', days: 45, hint: 'What is happening in your community' },
];
export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export const COUNTIES = [
  'Bomi', 'Bong', 'Gbarpolu', 'Grand Bassa', 'Grand Cape Mount', 'Grand Gedeh', 'Grand Kru', 'Lofa',
  'Margibi', 'Maryland', 'Montserrado', 'Nimba', 'River Cess', 'River Gee', 'Sinoe',
];

export const REPORT_REASONS = {
  false: 'False information or rumor',
  scam: 'Scam or asking for money',
  hate: 'Hate, tribal or religious insult',
  violence: 'Violence or threat',
  private: 'Shares somebody’s private information',
  sexual: 'Sexual or indecent content',
  other: 'Something else',
};

// This many different people must report something before it is hidden
// automatically while a moderator looks at it.
export const REPORTS_TO_HIDE = 3;
export const PAGE_SIZE = 15;
export { DAY };
