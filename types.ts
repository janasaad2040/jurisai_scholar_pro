
export enum Language {
  ARABIC = 'ar',
  ENGLISH = 'en'
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

export interface Thread {
  id: string;
  title: string;
  created_at: string;
  expires_at: string;
}

export interface ResearchRequest {
  topic: string;
  context?: string;
  language: Language;
  history?: ChatMessage[];
}

export interface GenerationState {
  isGenerating: boolean;
  content: string;
  error: string | null;
}

export interface UserProfile {
  id: string;
  plan: 'free' | 'pro';
  daily_usage: number;
  last_reset: string;
}
