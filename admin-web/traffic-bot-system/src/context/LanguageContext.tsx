"use client";

import React, { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Language, translations } from "@/lib/translations";

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string, variables?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [language, setLanguageState] = useState<Language>("vi");


  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const saved = localStorage.getItem('lang');
      if (saved === 'vi' || saved === 'en') setLanguageState(saved);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => { document.documentElement.lang = language; }, [language]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    if (typeof window !== "undefined") {
      localStorage.setItem("lang", lang);
    }
  };

  const t = (key: string, variables?: Record<string, string | number>): string => {
    function lookup(lang: Language) {
      let value: unknown = translations[lang];
      for (const part of key.split('.')) {
        if (!value || typeof value !== 'object' || !(part in value)) return;
        value = (value as Record<string, unknown>)[part];
      }
      return typeof value === 'string' ? value : undefined;
    }
    let result = lookup(language) ?? lookup('vi') ?? key;
    for (const [name, value] of Object.entries(variables ?? {})) {
      result = result.replaceAll('{' + name + '}', String(value));
    }
    return result;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
};
