import { useEffect, useMemo, useRef, useState } from "react";
import { designSystem } from "./design-system";
import { Text, TextInput } from "./Typography";
import { ActivityIndicator, FlatList, Image, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import WelcomeMap from "./WelcomeMap";
import * as Location from "expo-location";
import * as Crypto from "expo-crypto";
import { apiRequest, liveWebSocketUrl } from "./api";
import { skillDisplayNameForSeeker } from "./skill-display";

type LocationSuggestion = { placeId: string; label: string };

type ProviderPin = {
  id: string;
  skills: string[];
  distanceKm: number;
  latitude: number;
  longitude: number;
};

type Props = {
  onSignIn: () => void;
  onSignUp: () => void;
  onGoogle: () => void;
  showAuthActions?: boolean;
  onRequestSkill?: (skillCategory?: string) => void;
  onSelectSkill?: (skillCategory: string) => void;
  canRequestSkill?: boolean;
  profileComplete?: boolean;
  accountPendingReview?: boolean;
  onSelectRole?: (role: "provider" | "seeker") => void;
  onContentLayout?: () => void;
};

const DEFAULT_CENTER = { latitude: -26.2041, longitude: 28.0473 };

// AnySkill brand palette, based on the colours supplied from the approved logo.
const THEME = {
  background: designSystem.colors.canvas,
  surface: designSystem.colors.surface,
  navy: designSystem.colors.ink,
  blue: designSystem.colors.primary,
  green: designSystem.colors.accent,
  forest: designSystem.colors.primaryPressed,
  softBlue: designSystem.colors.soft,
  softGreen: designSystem.colors.soft,
  ink: designSystem.colors.ink,
  muted: designSystem.colors.muted,
  border: designSystem.colors.border,
  danger: designSystem.colors.danger,
};


type WelcomeSkill = { name: string; description: string; worker: string; scene: string; tint: string };

const WELCOME_SKILLS: WelcomeSkill[] = [
  { name: "Plumbing", description: "Leaks, pipes & drains", worker: "👨‍🔧", scene: "🚰", tint: "#E5F1FF" },
  { name: "Electrical", description: "Wiring & installations", worker: "👷", scene: "⚡", tint: "#FFF4D8" },
  { name: "Cleaning", description: "Home & office cleaning", worker: "🧑‍🔧", scene: "🧹", tint: "#E4F5EC" },
  { name: "Roadside Assistance", description: "Breakdowns & jump-starts", worker: "🧑‍🔧", scene: "🚗", tint: "#E9EFF8" },
  { name: "Driving (e-hailing)", description: "Rides & transport", worker: "🚕", scene: "🛣️", tint: "#E8F3FF" },
  { name: "Garden Services", description: "Lawn & garden care", worker: "🧑‍🌾", scene: "🌿", tint: "#E7F4E5" },
  { name: "Locksmith", description: "Locks & keys", worker: "🧑‍🔧", scene: "🔑", tint: "#F1EAFE" },
  { name: "Moving Truck", description: "Furniture & relocations", worker: "🧑‍🔧", scene: "🚚", tint: "#E8F2F5" },
  { name: "Painting", description: "Interior & exterior", worker: "🧑‍🎨", scene: "🖌️", tint: "#FCE9E5" },
  { name: "Courier", description: "Parcel collection & delivery", worker: "🛵", scene: "📦", tint: "#FFF0E0" },
  { name: "Automotive", description: "Repairs & diagnostics", worker: "🧑‍🔧", scene: "🔧", tint: "#E9EDF2" },
  { name: "Air Conditioning", description: "Installation, repairs & servicing", worker: "🧑‍🔧", scene: "❄️", tint: "#E9F7EF" },
  { name: "Appliance Repairs", description: "Washing machines & fridges", worker: "🧑‍🔧", scene: "🧺", tint: "#E9F2F5" },
  { name: "Tiling", description: "Floor & wall tiling", worker: "🧑‍🔧", scene: "🧱", tint: "#F2ECE5" },
  { name: "Welding", description: "Metalwork & fabrication", worker: "🧑‍🏭", scene: "🛠️", tint: "#E9EDF2" },
  { name: "Carpentry", description: "Doors, cupboards & woodwork", worker: "🧑‍🔧", scene: "🪚", tint: "#F5EBDD" },
  { name: "Roofing", description: "Roof repairs & installation", worker: "🧑‍🔧", scene: "🏠", tint: "#E5F1FF" },
  { name: "Ceiling Installation", description: "Ceilings & repairs", worker: "🧑‍🔧", scene: "🏗️", tint: "#FFF4D8" },
  { name: "Flooring", description: "Floor installation & repairs", worker: "🧑‍🔧", scene: "🪵", tint: "#E4F5EC" },
  { name: "Waterproofing", description: "Roof & wall waterproofing", worker: "🧑‍🔧", scene: "💧", tint: "#E9EFF8" },
  { name: "Gutter Cleaning", description: "Gutter cleaning & repairs", worker: "🧑‍🔧", scene: "🏠", tint: "#F1EAFE" },
  { name: "Glass and Window Repairs", description: "Glass, windows & frames", worker: "🧑‍🔧", scene: "🪟", tint: "#FCE9E5" },
  { name: "Door Installation and Repairs", description: "Door fitting & repairs", worker: "🧑‍🔧", scene: "🚪", tint: "#E5F1FF" },
  { name: "Garage Door Repairs", description: "Garage doors & motors", worker: "🧑‍🔧", scene: "🚗", tint: "#FFF4D8" },
  { name: "Handyman Services", description: "Everyday home repairs", worker: "🧑‍🔧", scene: "🛠️", tint: "#E4F5EC" },
  { name: "Wall Partitioning", description: "Drywall & partitions", worker: "🧑‍🔧", scene: "🧱", tint: "#E9EFF8" },
  { name: "Plastering", description: "Wall plastering & skimming", worker: "🧑‍🔧", scene: "🧱", tint: "#F1EAFE" },
  { name: "Bricklaying", description: "Brickwork & masonry", worker: "🧑‍🔧", scene: "🧱", tint: "#FCE9E5" },
  { name: "Deep Cleaning", description: "Detailed home & office cleaning", worker: "🧹", scene: "✨", tint: "#E5F1FF" },
  { name: "Carpet Cleaning", description: "Carpet washing & stain removal", worker: "🧹", scene: "🧼", tint: "#FFF4D8" },
  { name: "Upholstery Cleaning", description: "Sofa & fabric cleaning", worker: "🧹", scene: "🛋️", tint: "#E4F5EC" },
  { name: "Window Cleaning", description: "Residential & office windows", worker: "🧹", scene: "🪟", tint: "#E9EFF8" },
  { name: "Lawn Mowing", description: "Grass cutting & edging", worker: "🧑‍🌾", scene: "🌱", tint: "#F1EAFE" },
  { name: "Tree Trimming", description: "Pruning & branch removal", worker: "🧑‍🌾", scene: "🌳", tint: "#FCE9E5" },
  { name: "Landscaping", description: "Garden design & installation", worker: "🧑‍🌾", scene: "🌿", tint: "#E5F1FF" },
  { name: "Pool Cleaning", description: "Pool cleaning & maintenance", worker: "🧑‍🔧", scene: "🏊", tint: "#FFF4D8" },
  { name: "Pool Repairs", description: "Pool equipment & leak repairs", worker: "🧑‍🔧", scene: "🏊", tint: "#E4F5EC" },
  { name: "Pest Control", description: "Household & business pest control", worker: "🧑‍🔧", scene: "🐜", tint: "#E9EFF8" },
  { name: "Waste Removal", description: "Household & garden waste", worker: "🚚", scene: "♻️", tint: "#F1EAFE" },
  { name: "Pressure Washing", description: "Driveways, walls & paving", worker: "🧑‍🔧", scene: "💦", tint: "#FCE9E5" },
  { name: "Domestic Assistance", description: "Household help & support", worker: "🧑‍🔧", scene: "🏡", tint: "#E5F1FF" },
  { name: "Mobile Mechanic", description: "Vehicle repairs at your location", worker: "🧑‍🔧", scene: "🚘", tint: "#FFF4D8" },
  { name: "Car Battery Replacement", description: "Battery testing & replacement", worker: "🧑‍🔧", scene: "🔋", tint: "#E4F5EC" },
  { name: "Tyre Replacement", description: "Mobile tyre replacement", worker: "🧑‍🔧", scene: "🛞", tint: "#E9EFF8" },
  { name: "Tyre Repairs", description: "Punctures & tyre repairs", worker: "🧑‍🔧", scene: "🛞", tint: "#F1EAFE" },
  { name: "Car Diagnostics", description: "Vehicle fault diagnostics", worker: "🧑‍🔧", scene: "🖥️", tint: "#FCE9E5" },
  { name: "Vehicle Towing", description: "Vehicle recovery & towing", worker: "🚚", scene: "🚗", tint: "#E5F1FF" },
  { name: "Car Wash", description: "Vehicle washing", worker: "🧽", scene: "🚘", tint: "#FFF4D8" },
  { name: "Car Detailing", description: "Interior & exterior detailing", worker: "🧽", scene: "✨", tint: "#E4F5EC" },
  { name: "Windscreen Repairs", description: "Windscreen chips & replacement", worker: "🧑‍🔧", scene: "🚘", tint: "#E9EFF8" },
  { name: "Auto Electrical", description: "Vehicle electrical systems", worker: "🧑‍🔧", scene: "⚡", tint: "#F1EAFE" },
  { name: "Vehicle Air Conditioning", description: "Vehicle AC servicing & repairs", worker: "🧑‍🔧", scene: "❄️", tint: "#FCE9E5" },
  { name: "Furniture Removals", description: "Home & office furniture moves", worker: "🚚", scene: "🛋️", tint: "#E5F1FF" },
  { name: "Household Moving", description: "House moves & relocations", worker: "🚚", scene: "🏠", tint: "#FFF4D8" },
  { name: "Small Deliveries", description: "Local item collection & delivery", worker: "🛵", scene: "📦", tint: "#E4F5EC" },
  { name: "Heavy Goods Transport", description: "Large load transport", worker: "🚚", scene: "🚛", tint: "#E9EFF8" },
  { name: "Furniture Assembly", description: "Flat-pack & furniture assembly", worker: "🧑‍🔧", scene: "🪑", tint: "#F1EAFE" },
  { name: "Driver for Hire", description: "Private and business driving", worker: "🚗", scene: "🛣️", tint: "#FCE9E5" },
  { name: "Refrigeration Repairs", description: "Fridges, freezers & cold rooms", worker: "🧑‍🔧", scene: "🧊", tint: "#E5F1FF" },
  { name: "Solar Installation", description: "Solar panels & systems", worker: "🧑‍🔧", scene: "☀️", tint: "#FFF4D8" },
  { name: "Solar Maintenance", description: "Solar system servicing", worker: "🧑‍🔧", scene: "🔆", tint: "#E4F5EC" },
  { name: "Inverter Installation", description: "Inverter & battery systems", worker: "🧑‍🔧", scene: "🔋", tint: "#E9EFF8" },
  { name: "Backup Power Systems", description: "Backup power installation", worker: "🧑‍🔧", scene: "⚡", tint: "#F1EAFE" },
  { name: "Generator Repairs", description: "Generator servicing & repairs", worker: "🧑‍🔧", scene: "⚙️", tint: "#FCE9E5" },
  { name: "CCTV Installation", description: "Security camera installation", worker: "🧑‍🔧", scene: "📹", tint: "#E5F1FF" },
  { name: "Alarm System Installation", description: "Alarm systems & sensors", worker: "🧑‍🔧", scene: "🚨", tint: "#FFF4D8" },
  { name: "Electric Fence Installation", description: "Electric fencing & repairs", worker: "🧑‍🔧", scene: "⚡", tint: "#E4F5EC" },
  { name: "Gate Motor Repairs", description: "Gate motors & automation", worker: "🧑‍🔧", scene: "🚧", tint: "#E9EFF8" },
  { name: "Internet and Wi-Fi Setup", description: "Home & office connectivity", worker: "🧑‍🔧", scene: "📶", tint: "#F1EAFE" },
  { name: "Satellite Installation", description: "Satellite & television setup", worker: "🧑‍🔧", scene: "📡", tint: "#FCE9E5" },
  { name: "Building Contractors", description: "Building projects & construction", worker: "👷", scene: "🏗️", tint: "#E5F1FF" },
  { name: "Home Renovations", description: "Home upgrades & renovations", worker: "👷", scene: "🏠", tint: "#FFF4D8" },
  { name: "Kitchen Renovations", description: "Kitchen upgrades & fitting", worker: "👷", scene: "🍽️", tint: "#E4F5EC" },
  { name: "Bathroom Renovations", description: "Bathroom upgrades & fitting", worker: "👷", scene: "🚿", tint: "#E9EFF8" },
  { name: "Concrete Work", description: "Concrete slabs & structures", worker: "👷", scene: "🧱", tint: "#F1EAFE" },
  { name: "Paving", description: "Driveway & patio paving", worker: "👷", scene: "🧱", tint: "#FCE9E5" },
  { name: "Fencing", description: "Boundary & security fencing", worker: "🧑‍🔧", scene: "🚧", tint: "#E5F1FF" },
  { name: "Steel Fabrication", description: "Custom steelwork & fabrication", worker: "🧑‍🏭", scene: "🛠️", tint: "#FFF4D8" },
  { name: "Cabinet Making", description: "Custom cupboards & cabinets", worker: "🧑‍🔧", scene: "🪚", tint: "#E4F5EC" },
  { name: "Decking Installation", description: "Decks & outdoor platforms", worker: "🧑‍🔧", scene: "🪵", tint: "#E9EFF8" },
  { name: "Hairdressing", description: "Hair cutting & styling", worker: "💇", scene: "✂️", tint: "#F1EAFE" },
  { name: "Barber Services", description: "Men's grooming & haircuts", worker: "💈", scene: "✂️", tint: "#FCE9E5" },
  { name: "Makeup Services", description: "Makeup for events & occasions", worker: "💄", scene: "✨", tint: "#E5F1FF" },
  { name: "Beauty Therapy", description: "Beauty treatments & skincare", worker: "💆", scene: "🧴", tint: "#FFF4D8" },
  { name: "Massage Therapy", description: "Professional massage services", worker: "💆", scene: "👐", tint: "#E4F5EC" },
  { name: "Personal Training", description: "Fitness coaching & training", worker: "🏋️", scene: "💪", tint: "#E9EFF8" },
  { name: "Photography", description: "Events, portraits & products", worker: "📷", scene: "📸", tint: "#F1EAFE" },
  { name: "Videography", description: "Events & promotional videos", worker: "🎥", scene: "🎬", tint: "#FCE9E5" },
  { name: "Tutoring", description: "School & subject tutoring", worker: "🧑‍🏫", scene: "📚", tint: "#E5F1FF" },
  { name: "Computer Repairs", description: "Computer troubleshooting & repairs", worker: "🧑‍💻", scene: "💻", tint: "#FFF4D8" },
  { name: "Event Planning", description: "Event coordination & planning", worker: "🎉", scene: "📋", tint: "#E4F5EC" },
  { name: "Catering", description: "Food for events & functions", worker: "👨‍🍳", scene: "🍽️", tint: "#E9EFF8" },
  { name: "Baking", description: "Cakes, pastries & baked goods", worker: "👩‍🍳", scene: "🎂", tint: "#F1EAFE" },
  { name: "DJ Services", description: "DJs for events & parties", worker: "🎧", scene: "🎵", tint: "#FCE9E5" },
  { name: "Sound System Hire", description: "Event sound equipment", worker: "🧑‍🔧", scene: "🔊", tint: "#E5F1FF" },
  { name: "Event Decoration", description: "Event styling & decorations", worker: "🎨", scene: "🎈", tint: "#FFF4D8" },
  { name: "Waitering", description: "Event and function staff", worker: "🧑‍🍽️", scene: "🍽️", tint: "#E4F5EC" },
  { name: "Security Services", description: "Event & property security", worker: "🛡️", scene: "🔒", tint: "#E9EFF8" },
  { name: "Pet Grooming", description: "Pet washing & grooming", worker: "🐶", scene: "🛁", tint: "#F1EAFE" },
  { name: "Pet Sitting", description: "Pet care at home", worker: "🐶", scene: "🐾", tint: "#FCE9E5" },
  { name: "Borehole Services", description: "Drilling, pumps & maintenance", worker: "🧑‍🔧", scene: "💧", tint: "#E5F1FF" },
  { name: "Septic Tank Services", description: "Cleaning, repairs & installation", worker: "🧑‍🔧", scene: "🚽", tint: "#FFF4D8" },
  { name: "Smart Home Installation", description: "Smart devices & home automation", worker: "🧑‍🔧", scene: "🏠", tint: "#E4F5EC" },
  { name: "Safe Installation and Repairs", description: "Home & business safes", worker: "🧑‍🔧", scene: "🔐", tint: "#E9EFF8" },
  { name: "Chimney Cleaning", description: "Chimney cleaning & maintenance", worker: "🧑‍🔧", scene: "🏠", tint: "#F1EAFE" },
  { name: "Drain Cleaning", description: "Blocked drains & pipe clearing", worker: "🧑‍🔧", scene: "🚰", tint: "#FCE9E5" },
  { name: "Borehole Pump Repairs", description: "Borehole pump servicing", worker: "🧑‍🔧", scene: "⚙️", tint: "#E5F1FF" },
  { name: "Water Tank Installation", description: "Water storage tanks & fittings", worker: "🧑‍🔧", scene: "🛢️", tint: "#FFF4D8" },
  { name: "Water Filtration", description: "Water filters & purification", worker: "🧑‍🔧", scene: "💧", tint: "#E4F5EC" },
  { name: "Irrigation Systems", description: "Garden irrigation & sprinklers", worker: "🧑‍🌾", scene: "💦", tint: "#E9EFF8" },
  { name: "DStv Installation", description: "Satellite TV installation", worker: "🧑‍🔧", scene: "📡", tint: "#F1EAFE" },
  { name: "Blinds and Curtain Installation", description: "Blinds, rails & curtains", worker: "🧑‍🔧", scene: "🪟", tint: "#FCE9E5" },
  { name: "Furniture Restoration", description: "Furniture repairs & restoration", worker: "🧑‍🔧", scene: "🪑", tint: "#E5F1FF" },
  { name: "Upholstery Repairs", description: "Furniture fabric & padding repairs", worker: "🧑‍🔧", scene: "🛋️", tint: "#FFF4D8" },
  { name: "Laundry and Ironing", description: "Washing, ironing & folding", worker: "🧺", scene: "👕", tint: "#E4F5EC" },
  { name: "Babysitting and Childcare", description: "Babysitting & child supervision", worker: "🧑‍🍼", scene: "🧸", tint: "#E9EFF8" },
  { name: "Elderly Care Assistance", description: "Non-medical home support", worker: "🧑‍⚕️", scene: "🤝", tint: "#F1EAFE" },
  { name: "House Sitting", description: "Home checks & house sitting", worker: "🏡", scene: "🔑", tint: "#FCE9E5" },
  { name: "Personal Shopping", description: "Shopping & item collection", worker: "🛍️", scene: "🛒", tint: "#E5F1FF" },
  { name: "Errand Services", description: "Everyday errands & collections", worker: "🛵", scene: "📦", tint: "#FFF4D8" },
  { name: "Laundry Collection", description: "Laundry pickup & drop-off", worker: "🛵", scene: "🧺", tint: "#E4F5EC" },
  { name: "Home Organisation", description: "Decluttering & home organisation", worker: "🧑‍🔧", scene: "📦", tint: "#E9EFF8" },
  { name: "Cooking at Home", description: "In-home meal preparation", worker: "👨‍🍳", scene: "🍲", tint: "#F1EAFE" },
  { name: "Moving and Packing Assistance", description: "Packing & unpacking support", worker: "📦", scene: "🏠", tint: "#FCE9E5" },
  { name: "Computer Networking", description: "Network setup & troubleshooting", worker: "🧑‍💻", scene: "🌐", tint: "#E5F1FF" },
  { name: "Website Development", description: "Websites & web applications", worker: "🧑‍💻", scene: "💻", tint: "#FFF4D8" },
  { name: "Graphic Design", description: "Branding & visual design", worker: "🎨", scene: "🖌️", tint: "#E4F5EC" },
  { name: "IT Support", description: "Technical help & troubleshooting", worker: "🧑‍💻", scene: "🖥️", tint: "#E9EFF8" },
  { name: "Data Recovery", description: "Recovering lost files & data", worker: "🧑‍💻", scene: "💾", tint: "#F1EAFE" },
  { name: "Printing Services", description: "Document & promotional printing", worker: "🖨️", scene: "📄", tint: "#FCE9E5" },
  { name: "Accounting and Bookkeeping", description: "Accounts & financial records", worker: "🧑‍💼", scene: "📊", tint: "#E5F1FF" },
  { name: "Tax Preparation", description: "Tax returns & filing assistance", worker: "🧑‍💼", scene: "🧾", tint: "#FFF4D8" },
  { name: "Business Consulting", description: "Business advice & support", worker: "🧑‍💼", scene: "📈", tint: "#E4F5EC" },
  { name: "Translation Services", description: "Document & language translation", worker: "🗣️", scene: "🌍", tint: "#E9EFF8" },
  { name: "CV Writing", description: "CVs & professional profiles", worker: "🧑‍💼", scene: "📄", tint: "#F1EAFE" },
  { name: "Administrative Assistance", description: "Office & admin support", worker: "🧑‍💼", scene: "📋", tint: "#FCE9E5" },
  { name: "Motorcycle Repairs", description: "Motorcycle servicing & repairs", worker: "🧑‍🔧", scene: "🏍️", tint: "#E5F1FF" },
  { name: "Motorcycle Towing", description: "Motorcycle recovery & towing", worker: "🚚", scene: "🏍️", tint: "#FFF4D8" },
  { name: "Car Upholstery", description: "Vehicle seats & interior trim", worker: "🧑‍🔧", scene: "🚘", tint: "#E4F5EC" },
  { name: "Vehicle Spray Painting", description: "Vehicle paintwork", worker: "🧑‍🔧", scene: "🎨", tint: "#E9EFF8" },
  { name: "Panel Beating", description: "Vehicle body repairs", worker: "🧑‍🔧", scene: "🚘", tint: "#F1EAFE" },
  { name: "Vehicle Inspection", description: "Vehicle condition checks", worker: "🧑‍🔧", scene: "🔍", tint: "#FCE9E5" },
  { name: "Car Audio Installation", description: "Vehicle sound systems", worker: "🧑‍🔧", scene: "🔊", tint: "#E5F1FF" },
  { name: "Fleet Maintenance", description: "Business vehicle maintenance", worker: "🧑‍🔧", scene: "🚚", tint: "#FFF4D8" },
  { name: "Tailoring and Clothing Alterations", description: "Clothing alterations & tailoring", worker: "🧵", scene: "👔", tint: "#E4F5EC" },
  { name: "Sewing", description: "Sewing & fabric projects", worker: "🧵", scene: "🪡", tint: "#E9EFF8" },
  { name: "Shoe Repairs", description: "Shoe repairs & restoration", worker: "🧑‍🔧", scene: "👞", tint: "#F1EAFE" },
  { name: "Photography Editing", description: "Photo retouching & editing", worker: "🧑‍💻", scene: "📷", tint: "#FCE9E5" },
  { name: "Florists", description: "Flowers & arrangements", worker: "💐", scene: "🌷", tint: "#E5F1FF" },
  { name: "Wedding Planning", description: "Wedding coordination", worker: "🎉", scene: "💍", tint: "#FFF4D8" },
  { name: "Children's Party Services", description: "Children's parties & entertainment", worker: "🎈", scene: "🎂", tint: "#E4F5EC" },
  { name: "Pet Training", description: "Pet behaviour & obedience training", worker: "🐕", scene: "🎓", tint: "#E9EFF8" },
  { name: "Dog Walking", description: "Dog walking & exercise", worker: "🐕", scene: "🦮", tint: "#F1EAFE" },
  { name: "Pet Boarding", description: "Pet accommodation & care", worker: "🐾", scene: "🏡", tint: "#FCE9E5" },
];
const WELCOME_SKILL_CATEGORIES: Record<string, string> = {
  "Plumbing": "Home & Repairs",
  "Electrical": "Home & Repairs",
  "Cleaning": "Home & Repairs",
  "Roadside Assistance": "Home & Repairs",
  "Driving (e-hailing)": "Home & Repairs",
  "Garden Services": "Home & Repairs",
  "Locksmith": "Home & Repairs",
  "Moving Truck": "Home & Repairs",
  "Painting": "Home & Repairs",
  "Courier": "Home & Repairs",
  "Automotive": "Home & Repairs",
  "Air Conditioning": "Home & Repairs",
  "Appliance Repairs": "Home & Repairs",
  "Tiling": "Home & Repairs",
  "Welding": "Home & Repairs",
  "Carpentry": "Home & Repairs",
  "Roofing": "Home & Repairs",
  "Ceiling Installation": "Home & Repairs",
  "Flooring": "Home & Repairs",
  "Waterproofing": "Home & Repairs",
  "Gutter Cleaning": "Home & Repairs",
  "Glass and Window Repairs": "Home & Repairs",
  "Door Installation and Repairs": "Home & Repairs",
  "Garage Door Repairs": "Home & Repairs",
  "Handyman Services": "Home & Repairs",
  "Wall Partitioning": "Home & Repairs",
  "Plastering": "Home & Repairs",
  "Bricklaying": "Home & Repairs",
  "Deep Cleaning": "Cleaning & Garden",
  "Carpet Cleaning": "Cleaning & Garden",
  "Upholstery Cleaning": "Cleaning & Garden",
  "Window Cleaning": "Cleaning & Garden",
  "Lawn Mowing": "Cleaning & Garden",
  "Tree Trimming": "Cleaning & Garden",
  "Landscaping": "Cleaning & Garden",
  "Pool Cleaning": "Cleaning & Garden",
  "Pool Repairs": "Cleaning & Garden",
  "Pest Control": "Cleaning & Garden",
  "Waste Removal": "Cleaning & Garden",
  "Pressure Washing": "Cleaning & Garden",
  "Domestic Assistance": "Cleaning & Garden",
  "Mobile Mechanic": "Automotive",
  "Car Battery Replacement": "Automotive",
  "Tyre Replacement": "Automotive",
  "Tyre Repairs": "Automotive",
  "Car Diagnostics": "Automotive",
  "Vehicle Towing": "Automotive",
  "Car Wash": "Automotive",
  "Car Detailing": "Automotive",
  "Windscreen Repairs": "Automotive",
  "Auto Electrical": "Automotive",
  "Vehicle Air Conditioning": "Automotive",
  "Furniture Removals": "Transport & Delivery",
  "Motorcycle Towing": "Automotive",
  "Car Upholstery": "Automotive",
  "Vehicle Spray Painting": "Automotive",
  "Panel Beating": "Automotive",
  "Vehicle Inspection": "Automotive",
  "Car Audio Installation": "Automotive",
  "Fleet Maintenance": "Automotive",
  "Tailoring and Clothing Alterations": "Automotive",
  "Household Moving": "Transport & Delivery",
  "Small Deliveries": "Transport & Delivery",
  "Heavy Goods Transport": "Transport & Delivery",
  "Furniture Assembly": "Transport & Delivery",
  "Driver for Hire": "Transport & Delivery",
  "Refrigeration Repairs": "Transport & Delivery",
  "Solar Installation": "Electrical & Technology",
  "Solar Maintenance": "Electrical & Technology",
  "Inverter Installation": "Electrical & Technology",
  "Backup Power Systems": "Electrical & Technology",
  "Generator Repairs": "Electrical & Technology",
  "CCTV Installation": "Electrical & Technology",
  "Alarm System Installation": "Electrical & Technology",
  "Electric Fence Installation": "Electrical & Technology",
  "Gate Motor Repairs": "Electrical & Technology",
  "Internet and Wi-Fi Setup": "Electrical & Technology",
  "Satellite Installation": "Electrical & Technology",
  "Building Contractors": "Electrical & Technology",
  "Home Renovations": "Construction",
  "Kitchen Renovations": "Construction",
  "Bathroom Renovations": "Construction",
  "Concrete Work": "Construction",
  "Paving": "Construction",
  "Fencing": "Construction",
  "Steel Fabrication": "Construction",
  "Cabinet Making": "Construction",
  "Decking Installation": "Construction",
  "Hairdressing": "Construction",
  "Barber Services": "Construction",
  "Makeup Services": "Personal & Learning",
  "Beauty Therapy": "Personal & Learning",
  "Massage Therapy": "Personal & Learning",
  "Personal Training": "Personal & Learning",
  "Photography": "Personal & Learning",
  "Videography": "Personal & Learning",
  "Tutoring": "Personal & Learning",
  "Computer Repairs": "Personal & Learning",
  "Event Planning": "Personal & Learning",
  "Catering": "Personal & Learning",
  "Sewing": "Personal & Learning",
  "Shoe Repairs": "Personal & Learning",
  "Photography Editing": "Personal & Learning",
  "Florists": "Personal & Learning",
  "Wedding Planning": "Personal & Learning",
  "Children's Party Services": "Personal & Learning",
  "Pet Training": "Personal & Learning",
  "Dog Walking": "Personal & Learning",
  "Pet Boarding": "Personal & Learning",
  "Baking": "Events & Pets",
  "DJ Services": "Events & Pets",
  "Sound System Hire": "Events & Pets",
  "Event Decoration": "Events & Pets",
  "Waitering": "Events & Pets",
  "Security Services": "Events & Pets",
  "Pet Grooming": "Events & Pets",
  "Pet Sitting": "Events & Pets",
  "Borehole Services": "Events & Pets",
  "Septic Tank Services": "Specialist Home",
  "Smart Home Installation": "Specialist Home",
  "Safe Installation and Repairs": "Specialist Home",
  "Chimney Cleaning": "Specialist Home",
  "Drain Cleaning": "Specialist Home",
  "Borehole Pump Repairs": "Specialist Home",
  "Water Tank Installation": "Specialist Home",
  "Water Filtration": "Specialist Home",
  "Irrigation Systems": "Specialist Home",
  "DStv Installation": "Specialist Home",
  "Blinds and Curtain Installation": "Specialist Home",
  "Furniture Restoration": "Specialist Home",
  "Upholstery Repairs": "Specialist Home",
  "Laundry and Ironing": "Specialist Home",
  "Babysitting and Childcare": "Specialist Home",
  "Elderly Care Assistance": "Specialist Home",
  "House Sitting": "Household Assistance",
  "Personal Shopping": "Household Assistance",
  "Errand Services": "Household Assistance",
  "Laundry Collection": "Household Assistance",
  "Home Organisation": "Household Assistance",
  "Cooking at Home": "Household Assistance",
  "Moving and Packing Assistance": "Household Assistance",
  "Computer Networking": "Household Assistance",
  "Website Development": "Business & IT",
  "Graphic Design": "Business & IT",
  "IT Support": "Business & IT",
  "Data Recovery": "Business & IT",
  "Printing Services": "Business & IT",
  "Accounting and Bookkeeping": "Business & IT",
  "Tax Preparation": "Business & IT",
  "Business Consulting": "Business & IT",
  "Translation Services": "Business & IT",
  "CV Writing": "Business & IT",
  "Administrative Assistance": "Business & IT",
  "Motorcycle Repairs": "Business & IT"
};
const WELCOME_CATEGORY_OPTIONS = ["All", ...Array.from(new Set(Object.values(WELCOME_SKILL_CATEGORIES)))];


function AnimatedSkillCard({ skill, onPress }: { skill: WelcomeSkill; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Request ${skill.name}`} onPress={onPress} style={styles.skillCard}>
    <View style={[styles.skillScene, { backgroundColor: skill.tint }]}>
      <View style={styles.skillSceneShine} />
      <View style={styles.skillWorker}>
        <Text style={styles.skillWorkerEmoji}>{skill.worker}</Text>
      </View>
      <View style={styles.skillSceneObject}>
        <Text style={styles.skillSceneEmoji}>{skill.scene}</Text>
      </View>
      <View style={styles.skillSceneGround} />
    </View>
    <Text numberOfLines={1} style={styles.skillName}>{skill.name}</Text>
    <Text numberOfLines={1} style={styles.skillDescription}>{skill.description}</Text>
  </Pressable>;
}

function WelcomeLanding({ onSignIn, onSignUp, onSelectRole, onSelectSkill }: Pick<Props, "onSignIn" | "onSignUp" | "onSelectRole" | "onSelectSkill">) {
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const matchingSkills = WELCOME_SKILLS.filter((skill) =>
    `${skill.name} ${skill.description}`.toLowerCase().includes(search.trim().toLowerCase()) &&
    (selectedCategory === "All" || WELCOME_SKILL_CATEGORIES[skill.name] === selectedCategory),
  );

  return <View style={styles.welcomeLanding}>
    <View style={styles.welcomeBrowseHeader}>
    <View style={styles.welcomeBannerContainer}>
      <Image
        accessibilityLabel="AnySkill service professionals"
        source={require("../assets/images/Gemini_Generated_Image_hfulxhfulxhfulxh.jpeg")}
        resizeMode="contain"
        style={styles.welcomeBannerImage}
      />
      <View style={styles.welcomeIntroCopy}>
        <Text style={styles.welcomeIntroTitle}>Welcome to AnySkill</Text>
        <Text style={styles.welcomeIntroSubtitle}>Where skills meet opportunity. Find the help you need or offer your skills to others.</Text>
      </View>
    </View>
    <View style={styles.welcomeSearch}>
      <Text style={styles.welcomeSearchIcon}>⌕</Text>
      <TextInput accessibilityLabel="Search services" value={search} onChangeText={setSearch}
        placeholder="Search for a service..." placeholderTextColor="#788797"
        style={styles.welcomeSearchInput} returnKeyType="search" />
      {search.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel="Clear service search" onPress={() => setSearch("")}>
        <Text style={styles.welcomeClearSearch}>×</Text>
      </Pressable> : null}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.welcomeCategoryScroll} contentContainerStyle={styles.welcomeCategoryBar} keyboardShouldPersistTaps="handled">
      {WELCOME_CATEGORY_OPTIONS.map((category) => <Pressable key={category} accessibilityRole="button" accessibilityLabel={category} accessibilityState={{ selected: selectedCategory === category }} onPress={() => setSelectedCategory(category)} style={[styles.welcomeCategoryChip, selectedCategory === category && styles.welcomeCategoryChipSelected]}>
        <Text style={[styles.welcomeCategoryText, selectedCategory === category && styles.welcomeCategoryTextSelected]}>{category}</Text>
      </Pressable>)}
    </ScrollView>
    </View>
    <FlatList
      style={styles.welcomeMiddle}
      contentContainerStyle={styles.welcomeMiddleContent}
      data={matchingSkills}
      numColumns={3}
      keyExtractor={(skill) => skill.name}
      renderItem={({ item }) => <AnimatedSkillCard skill={item} onPress={() => onSelectSkill?.(item.name)} />}
      columnWrapperStyle={styles.welcomeSkillsGrid}
      initialNumToRender={15}
      maxToRenderPerBatch={15}
      windowSize={7}
      removeClippedSubviews={Platform.OS === "android"}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={<Text style={styles.welcomeNoResults}>No matching services. Try another search.</Text>}
    />
    <View style={styles.welcomeAuthFooter}>
      <View style={styles.welcomeJoinSection}>
        <Pressable accessibilityRole="button" accessibilityLabel="Join as a Service Provider" accessibilityHint="Create an account to offer your skills and earn money" onPress={() => onSelectRole ? onSelectRole("provider") : onSignUp()} style={styles.welcomeProviderButton}>
          <View style={styles.welcomeProviderIcon}><WelcomeActionIcon name="briefcase" /></View>
          <View style={styles.welcomeRoleCopy}>
            <Text style={styles.welcomeProviderButtonText}>Join as a Service Provider</Text>
            <Text style={styles.welcomeProviderButtonHint}>Offer your skills and earn money.</Text>
          </View>
          <Text style={styles.welcomeProviderArrow}>›</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Join as a Customer" accessibilityHint="Create an account to find trusted service providers" onPress={() => onSelectRole ? onSelectRole("seeker") : onSignUp()} style={styles.welcomeCustomerButton}>
          <View style={styles.welcomeCustomerIcon}><WelcomeActionIcon name="user-round" /></View>
          <View style={styles.welcomeRoleCopy}>
            <Text style={styles.welcomeCustomerButtonText}>Join as a Customer</Text>
            <Text style={styles.welcomeCustomerButtonHint}>Find trusted people for the job.</Text>
          </View>
          <Text style={styles.welcomeCustomerArrow}>›</Text>
        </Pressable>
      </View>
      <Text style={styles.welcomeSignInLabel}>Already have an account?</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Sign in" onPress={onSignIn} style={styles.welcomeSignInRow}>
        <WelcomeActionIcon name="user-circle" />
        <Text style={styles.welcomeSignInButtonText}>Sign in</Text>
      </Pressable>
    </View>
  </View>;
}

function WelcomeActionIcon({ name }: { name: "briefcase" | "user-round" | "user-circle" }) {
  const color = name === "user-round" ? "#176B45" : "#207E52";
  if (name === "briefcase") return <View style={styles.actionIconCanvas}>
    <View style={[styles.briefcaseHandle, { borderColor: color }]} />
    <View style={[styles.briefcaseBody, { borderColor: color }]}>
      <View style={[styles.briefcaseLatch, { backgroundColor: color }]} />
    </View>
    <View style={styles.actionIconPlusBadge}><Text style={styles.actionIconPlus}>+</Text></View>
  </View>;
  if (name === "user-round") return <View style={styles.actionIconCanvas}>
    <View style={[styles.userHead, { borderColor: color }]} />
    <View style={[styles.userShoulders, { borderColor: color }]} />
    <View style={styles.actionIconPlusBadge}><Text style={styles.actionIconPlus}>+</Text></View>
  </View>;
  return <View style={styles.signInIconCanvas}>
    <View style={styles.signInIconCircle}>
      <View style={[styles.signInIconHead, { borderColor: color }]} />
      <View style={[styles.signInIconShoulders, { borderColor: color }]} />
    </View>
  </View>;
}

export function WelcomeScreen({ onSignIn, onSignUp, showAuthActions = true, onRequestSkill, canRequestSkill = false, profileComplete = false, accountPendingReview = false, onSelectRole, onSelectSkill, onContentLayout }: Props) {
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [areaLabel, setAreaLabel] = useState("Detecting your location…");
  const [manualLocation, setManualLocation] = useState("");
  const [locationSuggestions, setLocationSuggestions] = useState<LocationSuggestion[]>([]);
  const [placesSessionToken, setPlacesSessionToken] = useState(() => Crypto.randomUUID());
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [providers, setProviders] = useState<ProviderPin[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(10);
  const [locating, setLocating] = useState(false);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [providerError, setProviderError] = useState("");
  const locationSelectionVersionRef = useRef(0);

  const mapCenter = coordinates ?? DEFAULT_CENTER;
  const mapZoom = Math.max(5, Math.min(14, 11 - Math.log2(radiusKm / 10)));

  // A persistent WebSocket stream pushes map snapshots whenever a Service Provider
  // goes online/offline or publishes a new GPS position. No manual refresh.
  useEffect(() => {
    if (showAuthActions || !coordinates) return;
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;
    setLoadingProviders(true);
    setProviderError("");
    const query = new URLSearchParams({
      latitude: String(coordinates.latitude),
      longitude: String(coordinates.longitude),
      radiusKm: String(radiusKm),
    });
    const connect = () => {
      if (!active) return;
      socket = new WebSocket(liveWebSocketUrl(`/marketplace/discover/providers/live?${query.toString()}`));
      socket.onmessage = (event) => {
        if (!active || typeof event.data !== "string") return;
        try {
          const result = JSON.parse(event.data) as ProviderPin[];
          setProviders(result);
          setSelectedProviderId((current) =>
            current && result.some((provider) => provider.id === current) ? current : null,
          );
          setLoadingProviders(false);
          setProviderError("");
        } catch {
          setProviderError("A live Service Provider map update could not be read.");
        }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        if (active) reconnectTimer = setTimeout(connect, 2000);
      };
    };
    connect();
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [coordinates, radiusKm, showAuthActions]);

  const chooseLocation = async () => {
    const version = ++locationSelectionVersionRef.current;
    setSearchingLocation(false);
    setLocating(true);
    setLocationError("");
    try {
      let permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) permission = await Location.requestForegroundPermissionsAsync();
      if (version !== locationSelectionVersionRef.current) return;
      if (!permission.granted) {
        setLocationError("Location permission is needed to find available Service Providers near you.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Platform.OS === "web" ? Location.Accuracy.High : Location.Accuracy.Balanced,
      });
      if (version !== locationSelectionVersionRef.current) return;
      const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setCoordinates(next);
      setAreaLabel("Your current area");
      try {
        const query = new URLSearchParams({ latitude: String(next.latitude), longitude: String(next.longitude) });
        const result = await apiRequest<{ label: string | null }>(`/marketplace/places/reverse-geocode?${query.toString()}`);
        if (version === locationSelectionVersionRef.current && result.label) setAreaLabel(result.label);
      } catch {
        // GPS coordinates remain usable if Google reverse geocoding is unavailable.
      }
    } catch (error) {
      if (version === locationSelectionVersionRef.current) {
        setLocationError(error instanceof Error ? error.message : "Could not determine your location. Please try again.");
      }
    } finally {
      if (version === locationSelectionVersionRef.current) setLocating(false);
    }
  };

  // Search Google Places API (New) through the AnySkill API. The Google key stays server-side.
  useEffect(() => {
    if (showAuthActions) return;
    const query = manualLocation.trim();
    if (query.length < 3) {
      setLocationSuggestions([]);
      setSearchingLocation(false);
      return;
    }
    let active = true;
    const timeout = setTimeout(async () => {
      setSearchingLocation(true);
      try {
        const params = new URLSearchParams({ input: query, sessionToken: placesSessionToken });
        if (coordinates) {
          params.set("latitude", String(coordinates.latitude));
          params.set("longitude", String(coordinates.longitude));
        }
        const result = await apiRequest<{ suggestions: LocationSuggestion[] }>(
          `/marketplace/places/autocomplete?${params.toString()}`,
        );
        if (active) setLocationSuggestions(result.suggestions ?? []);
      } catch {
        if (active) {
          setLocationSuggestions([]);
          setLocationError("Location search is temporarily unavailable. Please try again.");
        }
      } finally {
        if (active) setSearchingLocation(false);
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [manualLocation, placesSessionToken, coordinates, showAuthActions]);

  const selectLocation = async (suggestion: LocationSuggestion) => {
    const version = ++locationSelectionVersionRef.current;
    setLocating(false);
    setSearchingLocation(true);
    setLocationError("");
    try {
      const params = new URLSearchParams({ sessionToken: placesSessionToken });
      const place = await apiRequest<{
        placeId: string;
        label: string;
        latitude: number;
        longitude: number;
      }>(`/marketplace/places/details/${encodeURIComponent(suggestion.placeId)}?${params.toString()}`);
      if (version !== locationSelectionVersionRef.current) return;
      setCoordinates({ latitude: place.latitude, longitude: place.longitude });
      setAreaLabel(place.label || suggestion.label);
      setManualLocation("");
      setLocationSuggestions([]);
      // A Place Details request ends the current Google autocomplete session.
      setPlacesSessionToken(Crypto.randomUUID());
    } catch (error) {
      if (version === locationSelectionVersionRef.current) {
        setLocationError(error instanceof Error ? error.message : "Could not load the selected location.");
      }
    } finally {
      if (version === locationSelectionVersionRef.current) setSearchingLocation(false);
    }
  };

  // Detect the device location automatically when the welcome screen opens.
  useEffect(() => {
    if (!showAuthActions) void chooseLocation();
    // Run once on mount; manual search remains available to correct the detected area.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleProviders = providers;
  const selectedProvider = visibleProviders.find((provider) => provider.id === selectedProviderId);
  const mapMarkers = useMemo(() => visibleProviders.map((provider) => ({
    id: provider.id,
    coordinates: { latitude: provider.latitude, longitude: provider.longitude },
    skills: provider.skills,
    distanceKm: provider.distanceKm,
  })), [visibleProviders]);

  if (showAuthActions) return <WelcomeLanding onSignIn={onSignIn} onSignUp={onSignUp} {...(onSelectSkill ? { onSelectSkill } : {})} {...(onSelectRole ? { onSelectRole } : {})} />;

  return <View onLayout={onContentLayout} style={[styles.container, !showAuthActions && styles.seekerHomeContainer]}>
    <Text style={styles.heading}>Find help nearby.</Text>
    <View style={styles.locationSearchRow}><Text style={styles.locationSearchIcon}>⌕</Text>
      <TextInput
        accessibilityLabel="Search suburb, city or address"
        value={manualLocation}
        onChangeText={(value) => {
          if (!value.trim() && manualLocation.trim()) setPlacesSessionToken(Crypto.randomUUID());
          setManualLocation(value);
        }}
        placeholder="Search suburb, city or address"
        placeholderTextColor={THEME.muted}
        style={styles.locationSearchInput}
      />
      {searchingLocation || locating ? <ActivityIndicator color={THEME.blue} size="small" /> : null}
      <Text style={styles.locationSearchPin}>⌖</Text>
    </View>
    {locationSuggestions.length > 0 ? <View style={styles.locationSuggestions}>
      {locationSuggestions.map((suggestion, index) => <Pressable
        key={suggestion.placeId || String(index)}
        accessibilityRole="button"
        accessibilityLabel={`Select location ${suggestion.label}`}
        onPress={() => selectLocation(suggestion)}
        style={styles.locationSuggestion}
      >
        <View style={styles.suggestionPin}><Text style={styles.suggestionPinText}>⌖</Text></View>
        <Text numberOfLines={2} style={styles.locationSuggestionText}>{suggestion.label}</Text>
      </Pressable>)}
    </View> : manualLocation.trim().length >= 3 && !searchingLocation ? <Text style={styles.locationHint}>No matching places found. Try a different spelling.</Text> : null}
    {locationError ? <Text style={styles.error}>{locationError}</Text> : null}

    <View style={styles.mapFrame}>
      <View style={styles.mapHeader}>
        <Text style={styles.mapTitle}>Your location</Text>
        <Text numberOfLines={1} style={styles.mapAreaLabel}>{areaLabel}</Text>
      </View>
      <View style={styles.map}>
        <WelcomeMap
          center={mapCenter}
          zoom={mapZoom}
          radiusKm={radiusKm}
          seekerLocation={coordinates}
          markers={mapMarkers}
          selectedMarkerId={selectedProviderId}
          onSelectMarker={setSelectedProviderId}
        />
        {selectedProvider ? <View pointerEvents="none" style={styles.providerCallout}>
          <Text style={styles.calloutSkill}>{selectedProvider.skills.map(skillDisplayNameForSeeker).join(" · ")} · {selectedProvider.distanceKm.toFixed(1)} km away</Text>
        </View> : null}
        {!coordinates ? <View style={styles.mapPrompt}>
          <Text style={styles.mapPromptTitle}>Set your location</Text>
          <Text style={styles.mapPromptText}>Choose your location to see online Service Providers within their own service radius.</Text>
        </View> : null}
        {coordinates && !loadingProviders && visibleProviders.length === 0 ? <View style={styles.mapPrompt}>
          <Text style={styles.mapPromptTitle}>No available Service Providers yet</Text>
          <Text style={styles.mapPromptText}>Online Service Providers within their own service radius will appear here.</Text>
        </View> : null}
        {loadingProviders ? <View style={styles.mapLoading}><ActivityIndicator color={THEME.blue} /><Text style={styles.mapLoadingText}>Finding nearby Service Providers…</Text></View> : null}
      </View>
      {providerError ? <Text style={styles.error}>{providerError}</Text> : <Text style={styles.mapFoot}>{coordinates ? `${visibleProviders.length} online ${visibleProviders.length === 1 ? "Service Provider" : "Service Providers"} within ${radiusKm} km and their own travel radius` : "Your location and online Service Provider locations appear here."}</Text>}
    </View>
    <View style={styles.radiusSection}>
      <Text style={styles.radiusTitle}>Search radius</Text>
      <View style={styles.radiusOptions}>
        {[5, 10, 20, 50].map((radius) => <Pressable key={radius} accessibilityRole="button" accessibilityLabel={`Search within ${radius} kilometres`} accessibilityState={{ selected: radiusKm === radius }} onPress={() => setRadiusKm(radius)} style={[styles.radiusOption, radiusKm === radius && styles.radiusOptionSelected]}>
          <Text style={[styles.radiusOptionText, radiusKm === radius && styles.radiusOptionTextSelected]}>{radius} km</Text>
        </Pressable>)}
      </View>
    </View>


    {!showAuthActions ? <>
      {!profileComplete ? <Pressable accessibilityRole="button" accessibilityLabel="Complete your profile" onPress={() => onRequestSkill?.()} style={[styles.requestSkillButton, styles.seekerRequestSkillButton]}>
        <View style={styles.incompleteProfileDot} />
        <View style={styles.requestSkillCopy}>
          <Text style={styles.requestSkillTitle}>Complete your profile</Text>
          <Text style={styles.requestSkillSubtitle}>Complete your profile to get started on AnySkill.</Text>
        </View>
        <Text style={styles.requestSkillArrow}>›</Text>
      </Pressable> : accountPendingReview ? <View accessibilityRole="text" style={styles.pendingReview}>
        <View style={styles.pendingReviewDot} />
        <Text style={styles.pendingReviewText}>Account Pending Review</Text>
      </View> : canRequestSkill ? <Pressable accessibilityRole="button" accessibilityLabel="Request a skill provider" onPress={() => onRequestSkill?.()} style={styles.requestSkillButton}>
        <Text style={styles.requestSkillIcon}>＋</Text>
        <View style={styles.requestSkillCopy}>
          <Text style={styles.requestSkillTitle}>Request a skill provider</Text>
          <Text style={styles.requestSkillSubtitle}>Tell us what you need help with</Text>
        </View>
        <Text style={styles.requestSkillArrow}>›</Text>
      </Pressable> : null}
    </> : null}

    {showAuthActions ? <>
      <View style={styles.roleActions}>
        <Pressable accessibilityRole="button" accessibilityLabel="Continue as a Service Provider" onPress={() => onSelectRole ? onSelectRole("provider") : onSignUp()} style={styles.roleButton}><Text style={styles.roleIcon}>🧰</Text><Text style={styles.roleButtonText}>I'm a Service Provider</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Continue as a Customer" onPress={() => onSelectRole ? onSelectRole("seeker") : onSignUp()} style={styles.roleButton}><Text style={styles.roleIcon}>⌕</Text><Text style={styles.roleButtonText}>I'm a Customer</Text></Pressable>
      </View>
      <Text style={styles.footer}>Connecting people through skills and opportunity.</Text>
      <View style={styles.signInRow}><Text style={styles.signInPrompt}>Already have an account?</Text><Text onPress={onSignIn} style={styles.signInLink}> Sign in</Text></View>
    </> : null}
  </View>;
}

const styles = StyleSheet.create({

  welcomeLanding: { flex: 1, alignSelf: "stretch", minWidth: 0, minHeight: 0, paddingBottom: 0, position: "relative", overflow: "hidden" },
  welcomeMiddle: { flex: 1, minHeight: 0 },
  welcomeMiddleContent: { gap: 12, paddingBottom: 12 },
  welcomeBrowseHeader: { alignSelf: "stretch", minWidth: 0, gap: 10, paddingBottom: 8 },
  welcomeBannerContainer: { position: "relative", alignSelf: "stretch", width: "100%", minWidth: 0, aspectRatio: 2048 / 448, overflow: "hidden", backgroundColor: "#191F1C" },
  welcomeBannerImage: { width: "100%", height: "100%" },
  welcomeIntroCopy: { position: "absolute", top: 0, left: 0, width: "78%", maxWidth: 340, gap: 3, paddingHorizontal: 12, paddingTop: 7 },
  welcomeIntroTitle: { color: "#FFFFFF", fontSize: 17, lineHeight: 20, fontWeight: "900", textShadowColor: "rgba(0,0,0,0.8)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  welcomeIntroSubtitle: { color: "#FFFFFF", fontSize: 11, lineHeight: 13, fontWeight: "600", textShadowColor: "rgba(0,0,0,0.8)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  welcomeCategoryScroll: { flexGrow: 0, marginHorizontal: "1%" },
  welcomeCategoryBar: { flexDirection: "row", flexWrap: "nowrap", gap: 6, paddingRight: 0 },
  welcomeCategoryChip: { minHeight: 34, justifyContent: "center", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 0, borderWidth: 1, borderColor: "#D5DEE7", backgroundColor: "#FFFFFF" },
  welcomeCategoryChipSelected: { borderColor: "#191F1C", backgroundColor: "#191F1C" },
  welcomeCategoryText: { color: "#40536A", fontSize: 11, fontWeight: "800" },
  welcomeCategoryTextSelected: { color: "#FFFFFF" },
  welcomeHero: { backgroundColor: "#176B45", borderRadius: 0, paddingHorizontal: 17, paddingTop: 20, paddingBottom: 19, overflow: "hidden" },
  welcomeHeroEyebrow: { color: "#A8D8BC", fontSize: 11, fontWeight: "900", letterSpacing: 1.45, marginBottom: 10 },
  welcomeHeroTitle: { color: "#FFFFFF", fontSize: 27, lineHeight: 32, fontWeight: "900", letterSpacing: -0.8 },
  welcomeHeroSubtitle: { color: "#D5E8DD", fontSize: 12, lineHeight: 18, marginTop: 8 },
  welcomeSearch: { alignSelf: "stretch", minWidth: 0, marginHorizontal: "1%", flexGrow: 0, flexShrink: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 0, backgroundColor: "#FFFFFF", overflow: "hidden" },
  welcomeSearchIcon: { color: "#176B45", fontSize: 23, lineHeight: 26 },
  welcomeSearchInput: { flex: 1, flexBasis: 0, minWidth: 0, minHeight: 48, paddingHorizontal: 0, paddingVertical: 0, color: "#191F1C", fontSize: 16 },
  welcomeClearSearch: { color: "#59645E", fontSize: 22, minWidth: 44, minHeight: 44, textAlign: "center", textAlignVertical: "center" },
  welcomeMoreHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  welcomeMoreTitle: { color: "#191F1C", fontSize: 13, fontWeight: "900" },
  welcomeSkillsGrid: { justifyContent: "space-between", marginHorizontal: "1%", marginBottom: 6 },
  skillCard: { width: "31.8%", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 0, padding: 5, overflow: "hidden" },
  skillScene: { height: 36, borderRadius: 0, position: "relative", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  skillSceneShine: { position: "absolute", top: -28, right: -15, width: 92, height: 92, borderRadius: 0, backgroundColor: "rgba(255,255,255,0.48)" },
  skillWorker: { position: "absolute", left: "14%", bottom: 3, zIndex: 2 },
  skillWorkerEmoji: { fontSize: 21, lineHeight: 25 },
  skillSceneObject: { position: "absolute", right: "12%", bottom: 5, zIndex: 3 },
  skillSceneEmoji: { fontSize: 18, lineHeight: 22 },
  skillSceneGround: { position: "absolute", left: 7, right: 7, bottom: 3, height: 2, borderRadius: 0, backgroundColor: "rgba(30,55,75,0.10)" },
  skillName: { color: "#191F1C", fontSize: 11, fontWeight: "900", marginTop: 4 },
  skillDescription: { color: "#59645E", fontSize: 11, marginTop: 1, marginBottom: 0 },
  welcomeNoResults: { color: "#59645E", fontSize: 12, textAlign: "center", paddingVertical: 18 },
  welcomeAuthFooter: { alignSelf: "stretch", minWidth: 0, flexShrink: 0, paddingTop: 12, paddingBottom: 22, paddingHorizontal: 0, backgroundColor: "#F7F9F8", borderTopWidth: 1, borderTopColor: "#DDE5DF", gap: 10 },
  welcomeJoinSection: { alignSelf: "stretch", minWidth: 0, gap: 10, marginTop: 0 },
  welcomeJoinHeading: { gap: 2, marginBottom: 2 },
  welcomeJoinTitle: { color: "#191F1C", fontSize: 17, fontWeight: "900" },
  welcomeJoinSubtitle: { color: "#59645E", fontSize: 11 },
  welcomeRoleCopy: { flex: 1, minWidth: 0, gap: 3 },
  welcomeProviderIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center", marginRight: 10 },
  actionIconCanvas: { width: 22, height: 22, position: "relative", alignItems: "center", justifyContent: "center" },
  actionIconPlusBadge: { position: "absolute", right: -5, bottom: -4, width: 12, height: 12, borderRadius: 6, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  actionIconPlus: { color: "#207E52", fontSize: 11, lineHeight: 11, fontWeight: "900", textAlign: "center" },
  welcomeProviderIconText: { color: "#172C40", fontSize: 20 },
  welcomeCustomerIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center", marginRight: 10 },
  userHead: { position: "absolute", top: 1, width: 8, height: 8, borderWidth: 2, borderRadius: 4 },
  userShoulders: { position: "absolute", bottom: 1, width: 18, height: 9, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 10, borderTopRightRadius: 10 },
  briefcaseHandle: { position: "absolute", top: 1, width: 10, height: 7, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  briefcaseBody: { position: "absolute", top: 7, width: 22, height: 15, borderWidth: 2, borderRadius: 2, alignItems: "center", justifyContent: "center" },
  briefcaseLatch: { width: 4, height: 4, borderRadius: 1 },
  signInIconCanvas: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  signInIconCircle: { width: 28, height: 28, borderWidth: 2, borderColor: "#207E52", borderRadius: 14, alignItems: "center", justifyContent: "center", position: "relative" },
  signInIconHead: { position: "absolute", top: 4, width: 8, height: 8, borderWidth: 2, borderRadius: 4 },
  signInIconShoulders: { position: "absolute", bottom: 3, width: 16, height: 8, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 9, borderTopRightRadius: 9 },
  loginDoor: { position: "absolute", left: 1, top: 2, width: 12, height: 18, borderWidth: 2, borderRightWidth: 1, borderRadius: 2 },
  loginArrowLine: { position: "absolute", left: 8, top: 10, width: 13, height: 2, borderRadius: 1 },
  loginArrowHeadTop: { position: "absolute", right: 0, top: 5, width: 8, height: 8, borderTopWidth: 2, borderRightWidth: 2, transform: [{ rotate: "45deg" }] },
  loginArrowHeadBottom: { position: "absolute", right: 0, bottom: 5, width: 8, height: 8, borderBottomWidth: 2, borderRightWidth: 2, transform: [{ rotate: "-45deg" }] },
  welcomeCustomerIconText: { color: "#172C40", fontSize: 20 },
  welcomeProviderButton: { alignSelf: "stretch", minWidth: 0, marginHorizontal: "1%", flexShrink: 1, minHeight: 54, flexDirection: "row", alignItems: "center", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  welcomeProviderButtonText: { color: "#16334A", fontSize: 15, fontWeight: "800" },
  welcomeProviderButtonHint: { color: "#59645E", fontSize: 11, marginTop: 2 },
  welcomeProviderArrow: { color: "#94A3B8", fontSize: 25, fontWeight: "400", marginLeft: 8 },
  welcomeCustomerButton: { alignSelf: "stretch", minWidth: 0, marginHorizontal: "1%", flexShrink: 1, minHeight: 54, flexDirection: "row", alignItems: "center", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  welcomeCustomerButtonText: { color: "#16334A", fontSize: 15, fontWeight: "800" },
  welcomeCustomerButtonHint: { color: "#59645E", fontSize: 11, marginTop: 2 },
  welcomeCustomerArrow: { color: "#94A3B8", fontSize: 25, fontWeight: "400", marginLeft: 8 },
  welcomeSignInLabel: { color: "#59645E", fontSize: 11, textAlign: "center", marginTop: 1, marginBottom: -3 },
  welcomeSignInRow: { minHeight: 54, alignSelf: "stretch", minWidth: 0, marginHorizontal: "1%", flexShrink: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 14, paddingVertical: 10, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 16, gap: 10 },
  welcomeSignInButtonText: { color: "#16334A", fontSize: 14, fontWeight: "800" },
  welcomeFooter: { color: "#59645E", fontSize: 11, textAlign: "center", marginTop: 1, marginBottom: 4 },
  container: { gap: 8 },
  seekerHomeContainer: { gap: 10, paddingBottom: 24 },
  seekerRequestSkillButton: { minHeight: 58, paddingVertical: 8 },
  seekerRadiusDropdown: { minHeight: 48 },
  compactHeader: { flexDirection: "row", alignItems: "center", gap: 7, paddingTop: 2 },
  brandMark: { width: 29, height: 29, borderRadius: 8, backgroundColor: THEME.forest, alignItems: "center", justifyContent: "center" },
  brandMarkText: { color: THEME.surface, fontSize: 17, fontWeight: "900" },
  brandName: { color: THEME.navy, fontSize: 15, fontWeight: "900" },
  headerSpacer: { flex: 1 },
  requestSkillButton: { minHeight: 58, marginBottom: 6, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 15, paddingVertical: 9, backgroundColor: THEME.surface, borderWidth: 1, borderColor: THEME.blue, borderRadius: 15 },
  requestSkillIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: THEME.softBlue, color: THEME.blue, textAlign: "center", textAlignVertical: "center", fontSize: 23, fontWeight: "800", overflow: "hidden" },
  incompleteProfileDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: "#DC2626" },
  requestSkillCopy: { flex: 1, gap: 3 },
  requestSkillTitle: { color: THEME.navy, fontSize: 13, fontWeight: "900" },
  requestSkillSubtitle: { color: THEME.muted, fontSize: 11, lineHeight: 14 },
  requestSkillArrow: { color: THEME.blue, fontSize: 25, fontWeight: "700" },
  pendingReview: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingVertical: 5 },
  pendingReviewDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#D69E24" },
  pendingReviewText: { color: THEME.muted, fontSize: 11, fontWeight: "800" },

  eyebrow: { color: THEME.blue, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  heading: { color: THEME.navy, fontSize: 23, lineHeight: 28, fontWeight: "900", letterSpacing: -0.5 },
  locationCard: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: THEME.surface, borderColor: THEME.border, borderWidth: 1, borderRadius: 16, padding: 11 },
  locationIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: THEME.softBlue, alignItems: "center", justifyContent: "center" },
  locationIconText: { color: THEME.blue, fontSize: 23, fontWeight: "800" },
  locationCopy: { flex: 1 },
  locationLabel: { color: THEME.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  locationValue: { color: THEME.ink, fontSize: 13, fontWeight: "800", marginTop: 3 },
  locationDetected: { color: THEME.green, fontSize: 11, fontWeight: "900" },
  locationSearchRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, borderWidth: 1, borderColor: THEME.border, borderRadius: 11, backgroundColor: THEME.surface, paddingHorizontal: 10 },
  locationSearchIcon: { color: THEME.navy, fontSize: 20 },
  locationSearchPin: { color: THEME.muted, fontSize: 16 },
  locationSearchInput: { flex: 1, minHeight: 48, paddingHorizontal: 0, color: THEME.navy, fontSize: 16 },
  locationSuggestions: { backgroundColor: THEME.surface, borderColor: THEME.border, borderWidth: 1, borderRadius: 11, overflow: "hidden", marginTop: -5 },
  locationSuggestion: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: THEME.border },
  suggestionPin: { width: 28, height: 28, borderRadius: 8, backgroundColor: THEME.softBlue, alignItems: "center", justifyContent: "center" },
  suggestionPinText: { color: THEME.blue, fontSize: 18, fontWeight: "800" },
  locationSuggestionText: { flex: 1, color: THEME.navy, fontSize: 11, fontWeight: "700" },
  locationHint: { color: THEME.muted, fontSize: 11, paddingHorizontal: 3 },
  error: { color: THEME.danger, fontSize: 11, lineHeight: 16 },
  mapFrame: { backgroundColor: THEME.surface, borderWidth: 1, borderColor: THEME.border, borderRadius: 15, padding: 7 },
  mapHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 },
  mapTitle: { color: THEME.ink, fontSize: 12, fontWeight: "900" },
  mapAreaLabel: { color: THEME.muted, fontSize: 11, flexShrink: 1 },
  onlineIndicator: { flexDirection: "row", alignItems: "center", gap: 5 },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: THEME.green },
  onlineText: { color: THEME.forest, fontSize: 11, fontWeight: "800" },
  map: { width: "100%", aspectRatio: 1, borderRadius: 11, overflow: "hidden", backgroundColor: "#F7F9F8" },
  providerMarker: { position: "absolute", flexDirection: "row", alignItems: "center", gap: 4, zIndex: 2, elevation: 4 },
  markerLabel: { maxWidth: 150, backgroundColor: THEME.surface, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 5, shadowColor: "#000000", shadowOpacity: 0.16, shadowRadius: 3, elevation: 3 },
  markerLabelText: { color: THEME.ink, fontSize: 11, fontWeight: "900" },
  markerDot: { width: 17, height: 17, borderRadius: 9, backgroundColor: THEME.green, borderWidth: 2, borderColor: THEME.surface },
  markerDotSelected: { backgroundColor: THEME.blue, width: 20, height: 20, borderRadius: 10 },
  providerCallout: { position: "absolute", top: 10, left: 10, right: 10, backgroundColor: THEME.surface, borderRadius: 12, padding: 10, elevation: 5 },
  calloutSkill: { color: THEME.muted, fontSize: 11, marginTop: 3 },
  mapPrompt: { position: "absolute", left: 18, right: 18, top: "37%", backgroundColor: "rgba(255,255,255,0.94)", borderRadius: 14, padding: 15, alignItems: "center" },
  mapPromptTitle: { color: THEME.ink, fontSize: 13, fontWeight: "900" },
  mapPromptText: { color: THEME.muted, fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 4 },
  mapLoading: { position: "absolute", left: 10, right: 10, top: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.95)", borderRadius: 10, padding: 9 },
  mapLoadingText: { color: THEME.blue, fontSize: 11, fontWeight: "800" },
  mapFoot: { color: THEME.muted, fontSize: 11, marginTop: 7 },
  radiusSection: { flexDirection: "row", alignItems: "center", paddingHorizontal: 2, gap: 9, marginTop: 0 },
  radiusTitle: { color: THEME.navy, fontSize: 11, fontWeight: "800", flexShrink: 0 },
  radiusOptions: { flex: 1, flexDirection: "row", gap: 5 },
  radiusOption: { flex: 1, minWidth: 0, minHeight: 34, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 8, backgroundColor: THEME.surface, paddingHorizontal: 2 },
  radiusOptionSelected: { borderWidth: 2, borderColor: THEME.blue, backgroundColor: "#E9F7EF" },
  radiusOptionText: { color: "#40536A", fontSize: 12, fontWeight: "700" },
  radiusOptionTextSelected: { color: THEME.blue, fontWeight: "900" },
  roleActions: { flexDirection: "row", gap: 8, marginTop: 1 },
  roleButton: { flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderColor: THEME.border, backgroundColor: THEME.surface, borderRadius: 11, paddingHorizontal: 5 },
  roleIcon: { color: THEME.forest, fontSize: 16 },
  roleButtonText: { color: THEME.navy, fontSize: 11, fontWeight: "800", flexShrink: 1 },
  signInRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", marginTop: -3 },
  signInPrompt: { color: THEME.muted, fontSize: 11 },
  signInLink: { color: THEME.blue, fontSize: 11, fontWeight: "900" },
  primaryButton: { minHeight: 52, backgroundColor: THEME.blue, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  primaryText: { color: THEME.surface, fontSize: 13, fontWeight: "900" },
  secondaryButton: { minHeight: 48, borderRadius: 999, borderWidth: 1, borderColor: "#DDE5DF", backgroundColor: THEME.surface, alignItems: "center", justifyContent: "center", marginTop: 8 },
  secondaryText: { color: THEME.blue, fontSize: 12, fontWeight: "900" },
  googleButton: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, marginTop: 3, borderWidth: 1, borderColor: THEME.border, borderRadius: 999, backgroundColor: THEME.surface },
  googleIcon: { width: 20, height: 20 },
  googleText: { color: THEME.navy, fontSize: 12, fontWeight: "800" },
  footer: { color: THEME.muted, fontSize: 11, textAlign: "center", marginTop: 4, marginBottom: 8 },
});
