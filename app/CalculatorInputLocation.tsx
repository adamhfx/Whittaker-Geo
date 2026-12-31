"use client";

import { useEffect, useState, type RefObject } from "react";

type CalculatorInputLocationProps = {
  sectionName: string;
  scopeKey: string;
  scrollRegionRef: RefObject<HTMLElement | null>;
};

export function CalculatorInputLocation({ sectionName, scopeKey, scrollRegionRef }: CalculatorInputLocationProps) {
  const [path, setPath] = useState<string[]>([]);

  useEffect(() => {
    const region = scrollRegionRef.current;
    if (!region) return;
    let frame = 0;

    function updateLocation() {
      frame = 0;
      const toolbar = region!.closest(".app--calculator")?.querySelector<HTMLElement>(".calculator-toolbar");
      const top = getComputedStyle(region!).overflowY === "auto"
        ? region!.getBoundingClientRect().top + 12
        : (toolbar?.getBoundingClientRect().bottom ?? 0) + 12;
      const headings = Array.from(region!.querySelectorAll<HTMLElement>("h4, details > summary"))
        .filter((heading) => !heading.closest("dialog") && heading.getBoundingClientRect().height > 0);
      const active = headings.filter((heading) => heading.getBoundingClientRect().top <= top).at(-1) ?? headings[0];
      const next: string[] = [];
      if (active) {
        if (active.tagName === "SUMMARY") {
          const parentTitle = active.closest(".model-input-matrix__section")?.querySelector("h4")?.textContent?.trim();
          if (parentTitle) next.push(parentTitle);
          const title = (active.dataset.locationLabel ?? active.firstElementChild?.textContent ?? active.textContent)?.trim();
          if (title && title !== next[0]) next.push(title);
        } else if (active.textContent?.trim()) {
          next.push(active.textContent.trim());
        }
      }
      setPath((previous) => previous.join(" / ") === next.join(" / ") ? previous : next);
    }

    function scheduleUpdate() {
      if (!frame) frame = requestAnimationFrame(updateLocation);
    }

    updateLocation();
    region.addEventListener("scroll", scheduleUpdate, { passive: true });
    region.addEventListener("toggle", scheduleUpdate, true);
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(region);
    return () => {
      cancelAnimationFrame(frame);
      region.removeEventListener("scroll", scheduleUpdate);
      region.removeEventListener("toggle", scheduleUpdate, true);
      window.removeEventListener("scroll", scheduleUpdate);
      observer.disconnect();
    };
  }, [scopeKey, scrollRegionRef]);

  return (
    <nav className="calculator-input-location" aria-label="Current input location">
      <ol>
        <li>Inputs</li>
        <li aria-current={path.length ? undefined : "location"}><span aria-hidden="true">›</span>{sectionName}</li>
        {path.map((part, index) => <li key={part} aria-current={index === path.length - 1 ? "location" : undefined}><span aria-hidden="true">›</span><strong>{part}</strong></li>)}
      </ol>
    </nav>
  );
}
