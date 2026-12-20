import {
  BatteryCharging, Bell, BookOpen, Lightbulb, CalendarDays, ChartColumn, Check, Clock,
  Cloud, CodeXml, Compass, OctagonAlert, Database, FileText, Settings, Globe, Info,
  Lock, Cpu, CloudRain, Rocket, Search, Shield, Sparkles, Sun, Target, Thermometer,
  Trophy, TriangleAlert, Wrench, type LucideIcon,
} from "lucide-react";

// Card names are part of the message format. Use real components, not a glob:
// an absent asset folder used to build successfully but lose all thirty icons.
const artwork = {
  battery: BatteryCharging, bell: Bell, book: BookOpen, bulb: Lightbulb,
  calendar: CalendarDays, chart: ChartColumn, check: Check, clock: Clock,
  cloud: Cloud, code: CodeXml, compass: Compass, danger: OctagonAlert,
  database: Database, doc: FileText, gear: Settings, globe: Globe, info: Info,
  lock: Lock, microchip: Cpu, rain: CloudRain, rocket: Rocket, search: Search,
  shield: Shield, sparkle: Sparkles, sun: Sun, target: Target, thermometer: Thermometer,
  trophy: Trophy, warning: TriangleAlert, wrench: Wrench,
} satisfies Record<string, LucideIcon>;

export type Icon3dName = keyof typeof artwork;
export const ICON3D_NAMES = Object.freeze(Object.keys(artwork) as Icon3dName[]);

export function hasIcon3d(name: string): name is Icon3dName {
  return Object.hasOwn(artwork, name);
}

export function Icon3d({ name, size, className }: { name: Icon3dName; size: number; className?: string }) {
  const Glyph = artwork[name];
  return (
    <span aria-hidden="true" data-ol-icon={name} className={className ? `ol-icon3d ${className}` : "ol-icon3d"}
      style={{ width: size, height: size }}>
      <Glyph size="68%" strokeWidth={2.2} />
    </span>
  );
}
