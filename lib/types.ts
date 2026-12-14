export type Speed = "dc" | "ac" | "dcac" | "unknown";
export type Status = "working" | "busy" | "broken";

export type Charger = {
  id: string;
  name: string;
  network: string;
  lat: number;
  lng: number;
  address?: string | null;
  powerKW?: number | null;
  connectors?: string[];
  guns?: { type: string; kw: number | null }[];  // each connector and its power, when known
  speed: Speed;
  source: "ocm" | "osm" | "seed" | "community";
};

export type Profile = {
  id: string;
  display_name: string;
  car_model: string | null;
  city: string | null;
  vehicle_verified: boolean;
  avatar_path?: string | null;
  bio?: string | null;
  vehicle_kind?: "car" | "two" | "both" | null;
  interests?: string[];
  personality?: string | null;
  traits?: string[];
  prompts?: { q: string; a: string }[];
};

export type ConnectionState = "none" | "sent" | "received" | "connected";

export type ScorePart = { label: string; points: number };

export type Checkin = {
  id: string;
  charger_id: string;
  user_id: string;
  status: Status;
  note: string | null;
  photo_path: string | null;
  created_at: string;
  expires_at: string;
  distance_m?: number | null;
  issue?: string | null;
  zap_score?: number;
  keep?: boolean;
  media?: "photo" | "video";
  video_path?: string | null;
  music?: string | null;
  audience?: "public" | "crew" | "direct";
  look?: string | null;
  place_name?: string | null;
  challenge?: string | null;
  place_lat?: number | null;
  place_lng?: number | null;
  score_breakdown?: ScorePart[];
  profiles?: { display_name: string; car_model: string | null; avatar_path?: string | null } | null;
  chargers?: { name: string; lat: number; lng: number; network: string; connectors?: string[] } | null;
};

export type Review = {
  id: string;
  charger_id: string;
  user_id: string;
  rating: number;
  tags: string[];
  body: string | null;
  created_at: string;
  profiles?: { display_name: string; car_model: string | null; avatar_path?: string | null } | null;
  helpful: number;
  votedByMe: boolean;
};

export type FacilityKey =
  | "washroom" | "cafe" | "parking" | "open_24x7" | "covered"
  | "security" | "accessible" | "wifi" | "waiting_area";

export type FacilitySummary = { facility: FacilityKey; yes: number; no: number };

export type FoodPlace = {
  id: string;
  name: string;
  kind: string;
  cuisine?: string;
  lat: number;
  lng: number;
  distanceM: number;
  veg?: "only" | "yes";          // OpenStreetMap diet:vegetarian, when mapped
  hours?: string;                // opening_hours, when mapped
};

export type FoodTip = {
  id: string;
  user_id: string;
  name: string;
  note: string | null;
  created_at: string;
  profiles?: { display_name: string } | null;
};

export type LiveStatus = { status: Status; reports: number; lastAt: string };
