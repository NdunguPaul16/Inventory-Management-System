import { createContext, useContext } from 'react';

export interface Experience {
  advanced: boolean;
  select?: (advanced: boolean) => void;
}

export const ExperienceContext = createContext<Experience>({ advanced: false });

export function useExperience() {
  return useContext(ExperienceContext);
}
