"use client";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";

type Recognition = {
  lang: string; interimResults: boolean; start(): void; stop(): void;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void;
};
const recogniser = () => {
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
const never = () => () => {};

/** Browser speech in and out. No audio passes through our server. */
export function useVoice(onText: (text: string) => void) {
  const supported = useSyncExternalStore(never, () => Boolean(recogniser()), () => false);
  const [listening, setListening] = useState(false);
  const active = useRef<Recognition | null>(null);

  const toggle = useCallback(() => {
    if (active.current) return active.current.stop();
    const Recogniser = recogniser();
    if (!Recogniser) return;
    window.speechSynthesis?.cancel();
    const r = new Recogniser();
    r.lang = "en-IN";
    r.interimResults = false;
    r.onresult = (e) => onText(e.results[0][0].transcript);
    r.onend = r.onerror = () => { active.current = null; setListening(false); };
    active.current = r;
    setListening(true);
    r.start();
  }, [onText]);

  const speak = useCallback((text: string) => {
    if (!window.speechSynthesis) return;
    const words = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, "").replace(/₹\s?(\d+)/g, "$1 rupees"));
    words.lang = "en-IN";
    window.speechSynthesis.speak(words);
  }, []);

  return { supported, listening, toggle, speak };
}
