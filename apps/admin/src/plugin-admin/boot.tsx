import DashboardSlots from "./dashboard.tsx";
import PluginNav from "./nav.tsx";

/** The plugins' parts of the shell, loaded together after the first render. */
export default function Boot(props: { dashboard?: boolean | undefined; collapsed?: boolean }) {
  return props.dashboard ? <DashboardSlots /> : <PluginNav collapsed={props.collapsed ?? false} />;
}
