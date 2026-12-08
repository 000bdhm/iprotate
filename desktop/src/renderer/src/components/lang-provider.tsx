import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { LANG_KEY, detectLang, dictionary, type Dict, type Lang } from '@/lib/i18n';

type Ctx = { lang: Lang; setLang: (lang: Lang) => void; t: Dict };

const LangContext = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: dictionary.en });

export function LangProvider({ children }: { children: ReactNode }) {
  // Resolved before the first render so a saved Turkish UI never flashes English.
  const [lang, setLangState] = useState<Lang>(detectLang);

  useEffect(() => {
    document.documentElement.lang = lang;
    // The tray menu is native, so the main process needs the choice too.
    void window.iprotate.setLanguage(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      /* the choice still applies for this session */
    }
  }, []);

  return (
    <LangContext.Provider value={{ lang, setLang, t: dictionary[lang] }}>
      {children}
    </LangContext.Provider>
  );
}

export function useLang() {
  return useContext(LangContext);
}
