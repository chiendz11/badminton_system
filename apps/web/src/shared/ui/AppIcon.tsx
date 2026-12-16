import type { CSSProperties } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Award,
  Ban,
  BarChart3,
  Bell,
  BellRing,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Edit3,
  Eraser,
  Eye,
  EyeOff,
  Feather,
  Filter,
  Flame,
  Heart,
  History,
  Hourglass,
  Images,
  Inbox,
  Info,
  LineChart,
  Loader2,
  Lock,
  Mail,
  Map as MapIcon,
  MapPin,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Pencil,
  Phone,
  PieChart,
  PlusCircle,
  QrCode,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  Star,
  Store,
  Tags,
  Ticket,
  Trash2,
  User,
  UserCheck,
  Users,
  UserX,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";

const ICON_MAP: Record<string, LucideIcon> = {
  "arrow-down": ArrowDown,
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  "arrow-up": ArrowUp,
  ban: Ban,
  bell: Bell,
  bolt: Zap,
  building: Building2,
  bullhorn: Megaphone,
  "calendar-alt": Calendar,
  "calendar-check": CalendarCheck,
  "calendar-day": Calendar,
  "calendar-week": CalendarDays,
  "chart-bar": BarChart3,
  "chart-line": LineChart,
  "chart-pie": PieChart,
  "check-circle": CheckCircle2,
  "chevron-down": ChevronDown,
  "chevron-up": ChevronUp,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  clock: Clock,
  "comment-dots": MessageCircle,
  comments: MessagesSquare,
  "concierge-bell": BellRing,
  "credit-card": CreditCard,
  edit: Edit3,
  envelope: Mail,
  eraser: Eraser,
  "exchange-alt": ArrowLeftRight,
  "exclamation-circle": AlertCircle,
  "exclamation-triangle": AlertTriangle,
  eye: Eye,
  "eye-slash": EyeOff,
  filter: Filter,
  fire: Flame,
  heart: Heart,
  history: History,
  "hourglass-end": Hourglass,
  images: Images,
  inbox: Inbox,
  "info-circle": Info,
  lock: Lock,
  map: MapIcon,
  "map-marker-alt": MapPin,
  medal: Award,
  pen: Pencil,
  phone: Phone,
  "phone-alt": Phone,
  "plus-circle": PlusCircle,
  qrcode: QrCode,
  "redo-alt": RotateCw,
  search: Search,
  "shield-alt": ShieldCheck,
  "shuttle-van": Feather,
  spinner: Loader2,
  star: Star,
  store: Store,
  "sync-alt": RefreshCw,
  "table-tennis": Activity,
  tags: Tags,
  "ticket-alt": Ticket,
  times: X,
  "times-circle": XCircle,
  trash: Trash2,
  "trash-can": Trash2,
  "triangle-exclamation": AlertTriangle,
  user: User,
  "user-friends": Users,
  "user-lock": Lock,
  users: Users,
  "users-slash": UserX,
  "user-tag": UserCheck,
  xmark: X,
};

export interface AppIconProps {
  name?: string;
  className?: string;
  title?: string;
  style?: CSSProperties;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
}

/** Lightweight Lucide wrapper used while migrating legacy <i className="fas ..."> tags. */
export default function AppIcon({
  name,
  className = "",
  ...rest
}: AppIconProps) {
  const tokens = className.split(/\s+/).filter(Boolean);
  let resolvedName = name;
  let spin = false;
  const keptClasses: string[] = [];

  for (const token of tokens) {
    if (token === "fas" || token === "far" || token === "fab") continue;
    if (token === "fa-spin") {
      spin = true;
      continue;
    }
    if (token.startsWith("fa-")) {
      if (!resolvedName) resolvedName = token.slice(3);
      continue;
    }
    if (!resolvedName && token in ICON_MAP) {
      resolvedName = token;
      continue;
    }
    keptClasses.push(token);
  }

  const key = resolvedName?.startsWith("fa-")
    ? resolvedName.slice(3)
    : resolvedName || "circle";
  const Icon = ICON_MAP[key] || Info;
  const classes = [
    "inline-block shrink-0 w-[1em] h-[1em] align-[-0.125em]",
    ...(spin || key === "spinner" ? ["animate-spin"] : []),
    ...keptClasses,
  ].join(" ");

  return <Icon className={classes} {...rest} />;
}
