// The counter's island (ADR 0029): built by Vite into dist/<edition>/client/counter.js,
// with Preact from the page's import map.
import { type ComponentChild, h } from "preact";
import { useEffect, useState } from "preact/hooks";
import { type CounterProps, CounterView } from "../counter.ts";

export default function Counter(props: CounterProps): ComponentChild {
  const [length, setLength] = useState(0);
  // Hydrated: the block's root says so, as the base theme's islands do.
  useEffect(() => {
    document.getElementById(props.id)?.closest(".guestbook")?.setAttribute("data-enhanced", "");
  }, [props.id]);
  return h(CounterView, {
    ...props,
    length,
    onInput: (event: Event) => setLength((event.target as HTMLTextAreaElement).value.length),
  });
}
