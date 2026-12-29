import { PluginSlots } from "./slots.tsx";

/** The running plugins' dashboard panels (ADR 0037), each with its plugin's name. */
export default function DashboardSlots() {
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      <PluginSlots
        slot="dashboard"
        wrap={(label, children) => (
          <section aria-label={label} className="rounded-md border border-border p-4">
            <h2 className="mb-2 font-medium">{label}</h2>
            {children}
          </section>
        )}
      />
    </div>
  );
}
