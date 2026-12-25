const $ = (selector) => document.querySelector(selector);
const configuredApiBaseUrl = window.ANYSKILL_CONFIG?.apiBaseUrl || "https://anyskill-api.onrender.com/api/v1";
const state = { api: configuredApiBaseUrl.replace(/\/+$/, ""), accessToken: "", refreshToken: "", staff: null, staffMembers: [], dashboardMetrics: null, currentPage: "overview", platformData: {}, supportTickets: [], supportAssignees: [], activeSupportTicket: null };

const show = (element) => element.classList.remove("hidden");
const hide = (element) => element.classList.add("hidden");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const safeExternalUrl = (value) => {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
};
const initials = (value) => String(value || "S").trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "S";
const dateLabel = (value) => value ? new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium" }).format(new Date(value)) : "Date unavailable";
const qualificationExpiry = (value) => {
  if (!value) return { label: "No expiry date", status: "No expiry date supplied", className: "no-expiry", daysRemaining: null };
  const raw = String(value).trim().slice(0, 10);
  const isoParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const expiryDate = isoParts
    ? new Date(Date.UTC(Number(isoParts[1]), Number(isoParts[2]) - 1, Number(isoParts[3])))
    : new Date(value);
  if (Number.isNaN(expiryDate.getTime())) return { label: "Date unavailable", status: "Check date", className: "date-unknown", daysRemaining: null };
  const expiryUtc = Date.UTC(expiryDate.getUTCFullYear(), expiryDate.getUTCMonth(), expiryDate.getUTCDate());
  const todayParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).reduce((parts, part) => ({ ...parts, [part.type]: part.value }), {});
  const todayUtc = Date.UTC(Number(todayParts.year), Number(todayParts.month) - 1, Number(todayParts.day));
  const daysRemaining = Math.round((expiryUtc - todayUtc) / 86400000);
  if (daysRemaining < 0) return { label: dateLabel(value), status: "Expired", className: "expired", daysRemaining };
  if (daysRemaining <= 30) return { label: dateLabel(value), status: "Expiring soon", className: "expiring", daysRemaining };
  return { label: dateLabel(value), status: "Valid", className: "valid", daysRemaining };
};
const messageOf = (payload) => typeof payload?.message === "string" ? payload.message : Array.isArray(payload?.message) ? payload.message.join(", ") : "The request could not be completed.";

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  if (state.accessToken) headers.set("Authorization", `Bearer ${state.accessToken}`);
  let response = await fetch(`${state.api}${path}`, { ...options, headers });
  if (response.status === 401 && state.refreshToken && path !== "/auth/refresh") {
    const refreshed = await fetch(`${state.api}/auth/refresh`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: state.refreshToken }),
    });
    if (refreshed.ok) {
      const tokens = await refreshed.json();
      state.accessToken = tokens.accessToken;
      state.refreshToken = tokens.refreshToken;
      headers.set("Authorization", `Bearer ${state.accessToken}`);
      response = await fetch(`${state.api}${path}`, { ...options, headers });
    } else {
      signOut(false);
      throw new Error("Your session expired. Please sign in again.");
    }
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(messageOf(payload));
    error.status = response.status;
    throw error;
  }
  return payload;
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  show(node);
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => hide(node), 3200);
}

function signOut(callApi = true) {
  if (callApi && state.refreshToken) {
    fetch(`${state.api}/auth/logout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: state.refreshToken }) }).catch(() => {});
  }
  state.accessToken = "";
  state.refreshToken = "";
  state.staff = null;
  show($("#login-view"));
  hide($("#app-view"));
  $("#password").value = "";
}

const moduleDefinitions = {
  "user-providers": { group: "MARKETPLACE", title: "Providers", description: "Provider account register with All, Active, Suspended and application-status filters.", items: ["Provider profile and skills", "Identity verification state", "Availability and service areas", "Provider role status and account-level controls"], note: "The provider register UI is scoped here; connect it to a protected, paginated user-management API before showing live accounts or changing access." },
  "user-seekers": { group: "MARKETPLACE", title: "Seekers", description: "Seeker account register with All, Active and Suspended tabs.", items: ["Seeker profile and contact details", "Marketplace roles (including dual-role accounts)", "Account status and registration date", "Role-level suspension kept separate from whole-account suspension"], note: "The seeker register UI is scoped here; connect it to a protected, paginated user-management API before showing live accounts or changing access." },
  providers: { group: "MARKETPLACE", title: "Providers", description: "Live Provider register, skills, availability and service coverage.", items: ["Provider profile and approved skills", "Identity and Provider access status", "Availability, service areas and working radius", "Ratings received"], note: "Live read-only Provider records from the AnySkill database." },
  seekers: { group: "MARKETPLACE", title: "Seekers", description: "Live Seeker register and marketplace activity.", items: ["Seeker contact and account status", "Identity verification status", "Request and review totals", "Provider access shown separately for dual-mode accounts"], note: "Live read-only Seeker records from the AnySkill database." },
  requests: { group: "MARKETPLACE", title: "Requests & matching", description: "Service requests, matching waves and Provider responses.", items: ["Request status and search radius", "Matching waves and notification status", "Provider offers, declines and selection", "Linked job and payment state"], note: "Live request and matching records. Sensitive live GPS coordinates are not exposed." },
  media: { group: "CUSTOMER OPERATIONS", title: "Media records", description: "Uploaded evidence and completion media metadata.", items: ["Uploader and file metadata", "Purpose and processing status", "Upload and expiry timestamps"], note: "Live metadata only. Object storage keys and private file URLs are not exposed in this register." },
  jobs: { group: "MARKETPLACE", title: "Jobs & requests", description: "Central register for service requests and job engagements.", items: ["All jobs", "Informal services (service category, not a lifecycle status)", "Pending and matching", "In progress and scheduled", "Cancelled and completed", "Disputes and escalations"], note: "The read-only register now joins the latest 250 engagements to request, participant, lifecycle, dispute, payment and rating records. Cancellation and dispute decisions remain controlled by their dedicated workflows." },
  identity: { group: "TRUST & SAFETY", title: "Identity verification", description: "Review identity documents and the live selfie independently of skill decisions.", items: ["Identity documents and live selfie", "Separate identity decision and rejection reason", "Identity verification is required before skill approval"], note: "Identity verification is its own review queue. It does not approve or reject the user’s skills." },
  disputes: { group: "TRUST & SAFETY", title: "Disputes", description: "Review evidence, hear both parties and record an auditable outcome for disputed jobs.", items: ["Open and under-review disputes", "Seeker and Provider responses", "Secure evidence access", "Resolve in favour of either party or cancel the engagement", "Recorded staff decision and audit history"], note: "Only active Support Agents, Administrators and the Super Administrator can resolve cases. All outcomes are recorded against the staff account." },
  fraud: { group: "TRUST & SAFETY", title: "Fraud & risk", description: "Review suspicious activity and reported accounts.", items: ["Reported users and jobs", "Suspicious account patterns", "Transaction risk flags", "Investigation notes and outcomes"], note: "Risk signals and investigation records are not yet implemented. Do not present automated fraud prevention as an existing capability." },
  reviews: { group: "TRUST & SAFETY", title: "Ratings & reviews", description: "Moderate feedback and reported content.", items: ["Provider ratings and seeker feedback", "Reported reviews", "Content moderation queue", "Moderation audit history"], note: "The live view shows the two reciprocal ratings recorded against completed jobs. Reported-content moderation and moderation actions still need a separate workflow." },
  transactions: { group: "FINANCIALS", title: "Transactions", description: "Monitor payment attempts and completed marketplace payments.", items: ["Successful, pending and failed payments", "Transaction references and linked jobs", "Refund and chargeback references", "Reconciliation status"], note: "Payment gateway transaction records and webhook reconciliation are not yet connected. No payment totals are fabricated in this portal." },
  commissions: { group: "FINANCIALS", title: "Commissions", description: "Track the proposed marketplace commission model.", items: ["Seeker fee and provider commission", "Commission per completed transaction", "VAT and payment-fee treatment", "Commission adjustments and reporting"], note: "The current backend records a 10% platform share and 90% Provider share of the approved job amount. Gateway fees, VAT, refunds, chargebacks and payout costs remain separate; financial reporting and settlement controls are not yet integrated." },
  payouts: { group: "FINANCIALS", title: "Payouts & refunds", description: "Manage provider settlement and customer refunds.", items: ["Payout eligibility and status", "Payout history", "Refund requests and outcomes", "Chargeback tracking"], note: "Payout and refund operations require payment-provider integration, approval controls and immutable financial audit records." },
  support: { group: "CUSTOMER OPERATIONS", title: "Support tickets", description: "Manage seeker and provider support requests.", items: ["New, open and awaiting response", "Assigned support agent", "Priority and SLA tracking", "Escalation and resolution notes"], note: "Live support tickets with assignment, status and priority controls, customer replies, internal notes and audited staff actions." },
  notifications: { group: "CUSTOMER OPERATIONS", title: "Notifications", description: "Monitor operational and customer notifications.", items: ["Delivery status and failures", "In-app and push notifications", "Retry history", "Operational announcements"], note: "Read-only staff monitoring of recipients, message content, delivery status, per-device attempts and receipt outcomes. Retry and announcement controls still require dedicated APIs and permissions." },
  reports: { group: "ADMINISTRATION", title: "Reports & analytics", description: "Measure marketplace performance using verified operational data.", items: ["Provider and seeker growth", "Request-to-match conversion", "Job completion and cancellation rates", "Disputes, payments and commission reporting"], note: "Reports should be generated from validated source records and clearly show date ranges, definitions and data freshness." },
  audit: { group: "ADMINISTRATION", title: "Audit logs", description: "Review sensitive administrative actions and changes.", items: ["Actor, target and action", "Timestamp and recorded reason", "Before-and-after values where appropriate", "Search and export with restricted access"], note: "Read-only audit records are available for staff creation and changes, identity and skill decisions, and dispute resolutions. Coverage depends on the workflow writing an audit event." },
  settings: { group: "ADMINISTRATION", title: "System settings", description: "Manage controlled marketplace configuration.", items: ["Marketplace configuration", "Service categories", "Commission settings", "Operational feature flags"], note: "Settings must be versioned, permission-controlled and audited. Avoid editing production configuration directly from an unprotected browser form." }
};

const platformDataSections = new Set(["providers","seekers","requests","transactions","payouts","notifications","audit","reviews","media"]);
function platformRecordTitle(section,row){
 if(section==="providers"||section==="seekers")return row.providerProfile?.publicName||row.email||row.id;
 if(section==="requests")return row.title||row.skillCategory||row.id;
 if(section==="transactions")return (row.transactionType||"Transaction")+" · "+(row.engagement?.request?.title||"");
 if(section==="payouts")return row.request?.title||row.id;
 if(section==="notifications")return row.title||row.id;
 if(section==="audit")return row.action||row.id;
 if(section==="reviews")return (row.reviewType||"Review")+" · "+(row.engagement?.request?.title||row.id);
 if(section==="media")return row.originalName||row.id;
 return row.id||"Platform record";
}
function renderAdminAudit(rows){
 const root=$("#module-content"),records=Array.isArray(rows)?rows:[];
 root.innerHTML='<section class="panel admin-job-register"><div class="admin-job-toolbar"><input id="audit-search" type="search" placeholder="Search action, staff member, account or record"><select id="audit-action"><option value="">All actions</option>'+[...new Set(records.map(row=>row.action).filter(Boolean))].sort().map(action=>'<option value="'+escapeHtml(action)+'">'+escapeHtml(action.replaceAll("_"," "))+'</option>').join("")+'</select><button class="button button-light" id="audit-export" type="button">Export visible CSV</button><span class="module-state">'+records.length+' records · latest 250</span></div><div id="audit-results"></div></section>';
 const draw=()=>{
  const query=$("#audit-search").value.trim().toLowerCase(),action=$("#audit-action").value;
  const matches=records.filter(row=>{const haystack=[row.action,row.actor?.email,row.targetUser?.email,row.actor?.id,row.targetUser?.id,JSON.stringify(row.metadata||{})].join(" ").toLowerCase();return(!query||haystack.includes(query))&&(!action||row.action===action);});
  $("#audit-results").innerHTML=matches.length?matches.map(row=>{
   const metadata=row.metadata&&typeof row.metadata==="object"?row.metadata:{};
   const reason=metadata.reason||metadata.note||metadata.outcome||"No reason recorded";
   return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(String(row.action||"Administrative action").replaceAll("_"," "))+'</strong><div class="applicant-meta">'+escapeHtml(adminJobDate(row.createdAt))+' · '+escapeHtml(row.id||"")+'</div></div><span class="status-pill">AUDIT</span></div><div class="admin-job-facts"><div><small>Performed by</small><strong>'+escapeHtml(row.actor?.email||row.actor?.id||"Unknown")+'</strong></div><div><small>Target account</small><strong>'+escapeHtml(row.targetUser?.email||row.targetUser?.id||"Not recorded")+'</strong></div><div><small>Recorded reason / outcome</small><strong>'+escapeHtml(String(reason))+'</strong></div></div><details class="platform-record-details"><summary>View recorded metadata</summary><div class="admin-job-facts">'+renderAdminMetadata(metadata)+'</div></details></article>';
  }).join(""):'<div class="empty-state">No audit records match this search.</div>';
  $("#audit-export").disabled=matches.length===0;
  $("#audit-export").onclick=()=>{
   const columns=["createdAt","action","actorEmail","targetEmail","metadata"];
   const csvCell=value=>{let text=String(value??"");if(/^[\s]*[=+\-@\t\r]/.test(text))text="\'"+text;return '"' + text.replaceAll('"','""') + '"';};
   const csv=[columns.map(csvCell).join(","),...matches.map(row=>[row.createdAt||"",row.action||"",row.actor?.email||"",row.targetUser?.email||"",JSON.stringify(row.metadata||{})].map(csvCell).join(","))].join("\r\n");
   const blob=new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");
   link.href=url;link.download="anyskill-staff-audit.csv";link.click();URL.revokeObjectURL(url);
  };
 };
 $("#audit-search").addEventListener("input",draw);$("#audit-action").addEventListener("change",draw);draw();
}
function renderRequestRecord(row){
 const status=String(row.status||"UNKNOWN").replaceAll("_"," ");
 const seeker=row.seeker?.email||"Unavailable";
 const matchRows=Array.isArray(row.matches)?row.matches:[];
 const responseRows=Array.isArray(row.providerResponses)?row.providerResponses:[];
 const job=row.jobEngagement||null;
 const facts=[
  ["Service category",row.skillCategory||"Not specified"],
  ["Seeker",seeker],
  ["Service location",row.location||"Not provided"],
  ["Search radius",row.searchRadiusKm!=null?row.searchRadiusKm+" km":"Not set"],
  ["Delivery",String(row.deliveryMode||"Not specified").replaceAll("_"," ")],
  ["Matching wave",row.matchingWave??"Not started"],
  ["Created",adminJobDate(row.createdAt)],
  ["Last updated",adminJobDate(row.updatedAt)]
 ];
 const factHtml=facts.map(([label,value])=>'<div><small>'+escapeHtml(label)+'</small><strong>'+escapeHtml(value)+'</strong></div>').join("");
 const matchHtml=matchRows.length?matchRows.map(match=>'<div class="admin-financial-line">Wave '+escapeHtml(match.wave??"—")+' · '+escapeHtml(String(match.status||"UNKNOWN").replaceAll("_"," "))+' · Score '+escapeHtml(match.score??"—")+' · Notified '+escapeHtml(adminJobDate(match.notifiedAt))+'</div>').join(""):'<span class="admin-financial-line">No provider matches recorded.</span>';
 const responseHtml=responseRows.length?responseRows.map(response=>'<div class="admin-financial-line">'+escapeHtml(response.provider?.email||"Provider")+' · '+escapeHtml(String(response.status||"UNKNOWN").replaceAll("_"," "))+' · '+escapeHtml(adminJobDate(response.createdAt))+'</div>').join(""):'<span class="admin-financial-line">No provider responses recorded.</span>';
 const jobHtml=job?'<div class="admin-job-facts"><div><small>Job status</small><strong>'+escapeHtml(String(job.status||"—").replaceAll("_"," "))+'</strong></div><div><small>Final amount</small><strong>'+escapeHtml(adminMoney(job.finalAmountDue))+'</strong></div><div><small>Payment</small><strong>'+escapeHtml(String(job.paymentStatus||"—").replaceAll("_"," "))+'</strong></div><div><small>Provider payout</small><strong>'+escapeHtml(String(job.providerPayoutStatus||"—").replaceAll("_"," "))+'</strong></div></div>':'<span class="admin-financial-line">No linked job engagement.</span>';
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(row.title||row.skillCategory||"Service request")+'</strong><div class="applicant-meta">'+escapeHtml(row.skillCategory||"Uncategorised")+' · '+escapeHtml(seeker)+' · '+escapeHtml(adminJobDate(row.createdAt))+'</div></div><span class="status-pill">'+escapeHtml(status)+'</span></div><div class="admin-job-facts">'+factHtml+'</div><section class="admin-financial-list"><strong>Matching activity · '+matchRows.length+' provider match'+(matchRows.length===1?"":"es")+'</strong>'+matchHtml+'</section><section class="admin-financial-list"><strong>Provider responses · '+responseRows.length+'</strong>'+responseHtml+'</section><section class="admin-financial-list"><strong>Linked job & payment</strong>'+jobHtml+'</section><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Request ID: '+escapeHtml(row.id||"—")+'</div><div class="admin-financial-line">Preferred start: '+escapeHtml(adminJobDate(row.preferredStartAt))+'</div><div class="admin-financial-line">Next matching wave: '+escapeHtml(adminJobDate(row.matchingNextAt))+'</div><div class="admin-financial-line">Matching exhausted: '+escapeHtml(adminJobDate(row.matchingExhaustedAt))+'</div></details></article>';
}
function renderReviewRecord(row){
 const isSeekerReview=row.reviewType==="SEEKER_REVIEW";
 const type=isSeekerReview?"Seeker Review":"Provider Review";
 const reviewer=isSeekerReview?row.provider?.email:row.seeker?.email;
 const reviewedParty=isSeekerReview?row.seeker?.email:row.provider?.email;
 const requestInfo=row.engagement?.request||{};
 const ratings=isSeekerReview?[["Overall rating",row.rating]]:[["Skill rating",row.skillRating],["Platform rating",row.platformRating]];
 const ratingHtml=ratings.map(([label,value])=>{
  const rating=Number(value),valid=Number.isFinite(rating)&&rating>=1&&rating<=5;
  const stars=valid?"★".repeat(Math.round(rating))+"☆".repeat(5-Math.round(rating)):"Not rated";
  return '<div class="admin-financial-line"><strong>'+escapeHtml(label)+':</strong> '+escapeHtml(stars)+' · '+escapeHtml(valid?rating+"/5":"Not supplied")+'</div>';
 }).join("");
 const facts=[
  ["Review type",type],["Reviewer",reviewer||"Unavailable"],["Reviewed account",reviewedParty||"Unavailable"],
  ["Service category",row.skillCategory||"Not supplied"],["Job status",row.engagement?.status||"Not supplied"],
  ["Submitted",adminJobDate(row.createdAt)]
 ];
 const factHtml=facts.map(([label,value])=>'<div><small>'+escapeHtml(label)+'</small><strong>'+escapeHtml(value)+'</strong></div>').join("");
 const comment=String(row.comment||"").trim();
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(type)+' · '+escapeHtml(requestInfo.title||"Service review")+'</strong><div class="applicant-meta">'+escapeHtml(row.skillCategory||"Marketplace feedback")+' · '+escapeHtml(adminJobDate(row.createdAt))+'</div></div><span class="status-pill">'+escapeHtml(type)+'</span></div><section class="admin-financial-list"><strong>Rating</strong>'+ratingHtml+'</section><section class="admin-financial-list"><strong>Written feedback</strong><p>'+escapeHtml(comment||"No comment provided.")+'</p></section><div class="admin-job-facts">'+factHtml+'</div><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Review ID: '+escapeHtml(row.id||"—")+'</div><div class="admin-financial-line">Engagement ID: '+escapeHtml(row.engagement?.id||"Not linked")+'</div></details></article>';
}
function adminFileSize(value){
 const bytes=Number(value);if(!Number.isFinite(bytes)||bytes<0)return "—";
 if(bytes<1024)return bytes+" B";if(bytes<1024*1024)return (bytes/1024).toFixed(1)+" KB";
 return (bytes/(1024*1024)).toFixed(1)+" MB";
}
function adminStatus(value,fallback="Not recorded"){return String(value??fallback).replaceAll("_"," ");}
function renderAdminMetadata(value){
 const entries=value&&typeof value==="object"&&!Array.isArray(value)?Object.entries(value):[];
 if(!entries.length)return '<div class="admin-financial-line">No additional metadata recorded.</div>';
 return entries.map(([key,item])=>'<div><small>'+escapeHtml(key.replace(/([A-Z])/g," $1").replaceAll("_"," ").replace(/^./,char=>char.toUpperCase()))+'</small><strong>'+escapeHtml(item&&typeof item==="object"?JSON.stringify(item):item??"Not supplied")+'</strong></div>').join("");
}
function renderProviderRecord(row){
 const profile=row.providerProfile||{},skills=Array.isArray(row.providerSkills)?row.providerSkills:[];
 const facts=[["Email",row.email],["Phone",row.phone||"Not supplied"],["Provider access",adminStatus(row.providerRoleStatus)],["Seeker access",adminStatus(row.seekerRoleStatus)],["Identity verification",adminStatus(row.identityVerification)],["Registered",adminJobDate(row.createdAt)],["Availability",profile.isAvailable?"Available":"Unavailable"],["Service radius",profile.maxTravelDistanceKm!=null?profile.maxTravelDistanceKm+" km":"Not set"],["Hourly rate",profile.hourlyRate!=null?adminMoney(profile.hourlyRate):"Not set"],["Reviews received",row._count?.providerReviewsReceived??0]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 const skillHtml=skills.length?skills.map(skill=>'<div class="admin-financial-line"><strong>'+escapeHtml(skill.category||"Skill")+'</strong> · '+escapeHtml(adminStatus(skill.status))+' · '+escapeHtml(skill.isPaused?"Paused":"Active")+' · '+escapeHtml(skill.hourlyRate!=null?adminMoney(skill.hourlyRate):"Rate not set")+' · Submitted '+escapeHtml(adminJobDate(skill.submittedAt))+' · Reviewed '+escapeHtml(adminJobDate(skill.reviewedAt))+'</div>').join(""):'<div class="admin-financial-line">No provider skills recorded.</div>';
 const categories=Array.isArray(profile.skillCategories)?profile.skillCategories:[],areas=Array.isArray(profile.serviceAreas)?profile.serviceAreas:[];
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(profile.publicName||row.email||"Provider account")+'</strong><div class="applicant-meta">'+escapeHtml(row.email||"")+' · Registered '+escapeHtml(dateLabel(row.createdAt))+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.providerRoleStatus))+'</span></div><div class="admin-job-facts">'+factHtml+'</div><section class="admin-financial-list"><strong>Provider skills · '+skills.length+'</strong>'+skillHtml+'</section><section class="admin-financial-list"><strong>Service coverage</strong><div class="admin-financial-line">Categories: '+escapeHtml(categories.join(", ")||"Not recorded")+'</div><div class="admin-financial-line">Areas: '+escapeHtml(areas.join(", ")||"Not recorded")+'</div></section><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Account ID: '+escapeHtml(row.id||"—")+'</div></details></article>';
}
function renderSeekerRecord(row){
 const counts=row._count||{},facts=[["Email",row.email],["Phone",row.phone||"Not supplied"],["Seeker access",adminStatus(row.seekerRoleStatus)],["Provider access",adminStatus(row.providerRoleStatus)],["Identity verification",adminStatus(row.identityVerification)],["Registered",adminJobDate(row.createdAt)],["Service requests",counts.serviceRequests??0],["Reviews received",counts.seekerReviewsReceived??0]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(row.email||"Seeker account")+'</strong><div class="applicant-meta">Registered '+escapeHtml(dateLabel(row.createdAt))+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.seekerRoleStatus))+'</span></div><div class="admin-job-facts">'+factHtml+'</div><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Account ID: '+escapeHtml(row.id||"—")+'</div></details></article>';
}
function renderNotificationRecord(row){
 const deliveries=Array.isArray(row.deviceDeliveries)?row.deviceDeliveries:[],counts=deliveries.reduce((acc,item)=>{const key=String(item.status||"UNKNOWN");acc[key]=(acc[key]||0)+1;return acc;},{});
 const deliverySummary=Object.entries(counts).length?Object.entries(counts).map(([status,count])=>count+" "+adminStatus(status)).join(" · "):"No device delivery records";
 const deliveryHtml=deliveries.length?deliveries.map((item,index)=>'<div class="admin-financial-line">Device delivery '+(index+1)+' · '+escapeHtml(adminStatus(item.status))+' · Attempts '+escapeHtml(item.attempts??0)+' · Accepted '+escapeHtml(adminJobDate(item.acceptedAt))+' · Receipt checked '+escapeHtml(adminJobDate(item.receiptCheckedAt))+(item.lastError?' · Last error: '+escapeHtml(item.lastError):'')+'</div>').join(""):'<div class="admin-financial-line">No push-device delivery attempts recorded.</div>';
 const facts=[["Recipient",row.user?.email||"Unavailable"],["Delivery status",adminStatus(row.deliveryStatus)],["Notification attempts",row.attempts??0],["Read",row.readAt?adminJobDate(row.readAt):"Unread"],["Sent",adminJobDate(row.sentAt)],["Created",adminJobDate(row.createdAt)],["Device deliveries",deliveries.length],["Device outcome",deliverySummary]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 const payload=row.data&&typeof row.data==="object"?row.data:{};
 const eventHtml=renderAdminMetadata(payload);
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(row.title||"Notification")+'</strong><div class="applicant-meta">'+escapeHtml(row.user?.email||"Recipient unavailable")+' · '+escapeHtml(adminJobDate(row.createdAt))+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.deliveryStatus))+'</span></div><section class="admin-financial-list"><strong>Message</strong><p>'+escapeHtml(row.body||"No message body recorded.")+'</p></section><div class="admin-job-facts">'+factHtml+'</div><section class="admin-financial-list"><strong>Push delivery detail · '+deliveries.length+'</strong>'+deliveryHtml+'</section><details class="platform-record-details"><summary>Notification event data</summary><div class="admin-job-facts">'+eventHtml+'</div><div class="admin-financial-line">Notification ID: '+escapeHtml(row.id||"—")+'</div></details></article>';
}
function renderTransactionRecord(row){
 const job=row.engagement||{},requestInfo=job.request||{},response=job.response||{};
 const facts=[["Transaction type",adminStatus(row.transactionType)],["Status",adminStatus(row.status)],["Amount",adminMoney(row.amount,row.currency||"ZAR")],["Mode",adminStatus(row.mode)],["Payment provider",row.externalProvider||"Not recorded"],["External reference",row.externalReference||"Not recorded"],["Initiated",adminJobDate(row.initiatedAt)],["Completed",adminJobDate(row.completedAt)],["Failed",adminJobDate(row.failedAt)],["Failure reason",row.failureReason||"None recorded"]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(requestInfo.title||"Marketplace transaction")+'</strong><div class="applicant-meta">'+escapeHtml(requestInfo.skillCategory||"Service")+' · '+escapeHtml(adminJobDate(row.completedAt||row.initiatedAt))+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.status))+'</span></div><div class="admin-job-facts">'+factHtml+'</div><section class="admin-financial-list"><strong>Linked marketplace job</strong><div class="admin-financial-line">Seeker: '+escapeHtml(requestInfo.seeker?.email||"Unavailable")+'</div><div class="admin-financial-line">Provider: '+escapeHtml(response.provider?.email||"Unavailable")+'</div><div class="admin-financial-line">Job status: '+escapeHtml(adminStatus(job.status))+'</div><div class="admin-financial-line">Engagement ID: '+escapeHtml(job.id||"Not linked")+'</div></section><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Transaction ID: '+escapeHtml(row.id||"—")+'</div></details></article>';
}
function renderPayoutRecord(row){
 const requestInfo=row.request||{},provider=row.response?.provider||{},transactions=Array.isArray(row.financialTransactions)?row.financialTransactions:[];
 const transactionHtml=transactions.length?transactions.map(tx=>'<div class="admin-financial-line">'+escapeHtml(adminStatus(tx.transactionType))+' · '+escapeHtml(adminStatus(tx.status))+' · '+escapeHtml(adminMoney(tx.amount,tx.currency||"ZAR"))+' · '+escapeHtml(adminStatus(tx.mode))+'</div>').join(""):'<div class="admin-financial-line">No linked financial transactions.</div>';
 const facts=[["Job status",adminStatus(row.status)],["Payout status",adminStatus(row.providerPayoutStatus)],["Customer payment",adminStatus(row.paymentStatus)],["Approved job amount",adminMoney(row.finalAmountDue)],["Provider",provider.email||"Unavailable"],["Seeker",requestInfo.seeker?.email||"Unavailable"],["Payout simulated at",adminJobDate(row.providerPayoutSimulatedAt)],["Last updated",adminJobDate(row.updatedAt)]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(requestInfo.title||"Provider payout")+'</strong><div class="applicant-meta">'+escapeHtml(requestInfo.skillCategory||"Service")+' · '+escapeHtml(provider.email||"Provider unavailable")+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.providerPayoutStatus))+'</span></div><div class="admin-job-facts">'+factHtml+'</div><section class="admin-financial-list"><strong>Linked financial transactions · '+transactions.length+'</strong>'+transactionHtml+'</section><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Engagement ID: '+escapeHtml(row.id||"—")+'</div></details></article>';
}
function renderMediaRecord(row){
 const facts=[["Uploader",row.user?.email||"Unavailable"],["Purpose",adminStatus(row.purpose)],["Processing status",adminStatus(row.status)],["File type",row.contentType||"Unknown"],["File size",adminFileSize(row.sizeBytes)],["Uploaded",adminJobDate(row.uploadedAt)],["Expires",adminJobDate(row.expiresAt)],["Created",adminJobDate(row.createdAt)]];
 const factHtml=facts.map(([k,v])=>'<div><small>'+escapeHtml(k)+'</small><strong>'+escapeHtml(v)+'</strong></div>').join("");
 return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>'+escapeHtml(row.originalName||"Uploaded media")+'</strong><div class="applicant-meta">'+escapeHtml(row.user?.email||"Uploader unavailable")+' · '+escapeHtml(adminStatus(row.purpose))+'</div></div><span class="status-pill">'+escapeHtml(adminStatus(row.status))+'</span></div><div class="admin-job-facts">'+factHtml+'</div><details class="platform-record-details"><summary>Technical details</summary><div class="admin-financial-line">Asset ID: '+escapeHtml(row.id||"—")+'</div><div class="admin-financial-line">Private storage keys and URLs are intentionally not displayed.</div></details></article>';
}
function renderPlatformRegister(section,rows){
 const root=$("#module-content"),records=Array.isArray(rows)?rows:[];
 const statuses=[...new Set(records.map(row=>({notifications:row.deliveryStatus,providers:row.providerRoleStatus,seekers:row.seekerRoleStatus,payouts:row.providerPayoutStatus,reviews:row.reviewType}[section]??row.status??row.identityVerification)).filter(Boolean))].sort();
 root.innerHTML='<section class="panel admin-job-register"><div class="admin-job-toolbar"><input id="platform-search" type="search" placeholder="'+({requests:"Search title, category, Seeker or location",reviews:"Search service, reviewer, account or feedback",notifications:"Search title, message, recipient or event type",providers:"Search provider, email, skill or service area",seekers:"Search email or account",transactions:"Search service, participant, reference or transaction type",payouts:"Search service, Provider, Seeker or payout status",media:"Search filename, uploader or media purpose"}[section]||"Search live platform records")+'"><select id="platform-status"><option value="">'+(section==="reviews"?"All review types":"All statuses")+'</option>'+statuses.map(status=>'<option value="'+escapeHtml(status)+'">'+escapeHtml(String(status).replaceAll("_"," "))+'</option>').join("")+'</select><span class="module-state">'+records.length+' records · latest 250</span></div><div id="platform-results"></div></section>';
 const draw=()=>{
  const query=$("#platform-search").value.trim().toLowerCase(),status=$("#platform-status").value;
  const matches=records.filter(row=>{
   const rowStatus=({notifications:row.deliveryStatus,providers:row.providerRoleStatus,seekers:row.seekerRoleStatus,payouts:row.providerPayoutStatus,reviews:row.reviewType}[section]??row.status??row.identityVerification??"");
   const searchable=({requests:[row.title,row.skillCategory,row.description,row.location,row.seeker?.email,row.id],reviews:[row.reviewType,row.engagement?.request?.title,row.skillCategory,row.seeker?.email,row.provider?.email,row.comment,row.id],notifications:[row.title,row.body,row.user?.email,row.data?.type,row.deliveryStatus,row.id],providers:[row.providerProfile?.publicName,row.email,row.phone,row.providerRoleStatus,row.identityVerification,...(row.providerProfile?.skillCategories||[]),...(row.providerProfile?.serviceAreas||[]),...(row.providerSkills||[]).map(skill=>skill.category)],seekers:[row.email,row.phone,row.seekerRoleStatus,row.providerRoleStatus,row.identityVerification],transactions:[row.transactionType,row.status,row.externalReference,row.externalProvider,row.engagement?.request?.title,row.engagement?.request?.skillCategory,row.engagement?.request?.seeker?.email,row.engagement?.response?.provider?.email],payouts:[row.providerPayoutStatus,row.status,row.request?.title,row.request?.skillCategory,row.request?.seeker?.email,row.response?.provider?.email],media:[row.originalName,row.purpose,row.status,row.contentType,row.user?.email]}[section]||[JSON.stringify(row)]).join(" ");
   return(!query||searchable.toLowerCase().includes(query))&&(!status||rowStatus===status);
  });
  $("#platform-results").innerHTML=matches.length?matches.map(row=>{
   if(section==="requests")return renderRequestRecord(row);
   if(section==="reviews")return renderReviewRecord(row);
   if(section==="notifications")return renderNotificationRecord(row);
   if(section==="providers")return renderProviderRecord(row);
   if(section==="seekers")return renderSeekerRecord(row);
   if(section==="transactions")return renderTransactionRecord(row);
   if(section==="payouts")return renderPayoutRecord(row);
   if(section==="media")return renderMediaRecord(row);
   return '<article class="application-row admin-job-card"><strong>'+escapeHtml(platformRecordTitle(section,row))+'</strong><div class="admin-financial-line">No dedicated presentation is configured for this record type.</div></article>';
  }).join(""):'<div class="empty-state">No records match this search.</div>';
 };
 $("#platform-search").addEventListener("input",draw);$("#platform-status").addEventListener("change",draw);draw();
}
async function loadPlatformData(section){
 const root=$("#module-content");root.innerHTML='<div class="loading-state">Loading live '+escapeHtml(section)+' records…</div>';
 try{const rows=await request("/admin/platform-data/"+encodeURIComponent(section));state.platformData[section]=Array.isArray(rows)?rows:[];$("#module-status").textContent="Live API records · refreshed "+new Date().toLocaleTimeString("en-ZA");if(section==="audit")renderAdminAudit(state.platformData[section]);else renderPlatformRegister(section,state.platformData[section]);}
 catch(error){root.innerHTML='<section class="panel"><div class="alert alert-error">'+escapeHtml(error.message||"Could not load platform records.")+'</div><button class="button button-light" id="platform-retry">Retry</button></section>';$("#platform-retry")?.addEventListener("click",()=>loadPlatformData(section));}
}

function renderModulePage(page) {
  const module = moduleDefinitions[page];
  $("#module-eyebrow").textContent = module.group;
  $("#module-title").textContent = module.title + ".";
  $("#module-description").textContent = module.description;
  if (page === "disputes") { $("#module-status").textContent = "Live dispute queue"; $("#module-content").innerHTML = '<div class="panel"><p>Loading live dispute records…</p></div>'; void loadAdminDisputes(); return; }
  if (page === "jobs") { $("#module-status").textContent = "Live operational records"; void loadAdminJobs(false); return; }
  if (page === "audit") { $("#module-status").textContent = "Read-only staff audit · latest 250"; void loadPlatformData("audit"); return; }
  if (platformDataSections.has(page)) { void loadPlatformData(page); return; }
  $("#module-status").textContent = "API integration required";
  $("#module-content").innerHTML = '<section class="panel module-detail-panel"><div class="module-detail-heading"><strong>Planned administration capabilities</strong><span class="module-state">Not connected to live records</span></div><ul>' +
    module.items.map((item) => '<li>' + escapeHtml(item) + '</li>').join("") +
    '</ul><div class="module-integration-note"><strong>Implementation note</strong><p>' + escapeHtml(module.note) + '</p></div></section>';
}



function adminJobDate(value) {
  return value ? new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Not recorded";
}
function adminMoney(value, currency = "ZAR") {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("en-ZA", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount) : "—";
}
function renderAdminJobs(rows, reviewsOnly = false) {
  const root = $("#module-content");
  const list = (rows || []).filter((job) => !reviewsOnly || job.review || job.seekerReview);
  const statuses = [...new Set(list.map((job) => job.status))].sort();
  root.innerHTML = '<section class="panel admin-job-register"><div class="admin-job-toolbar"><input id="admin-job-search" type="search" placeholder="Search title, category, Seeker or Provider"><select id="admin-job-status"><option value="">All job statuses</option>' +
    statuses.map((status) => '<option value="' + escapeHtml(status) + '">' + escapeHtml(status.replaceAll("_", " ")) + '</option>').join("") +
    '</select><span class="module-state">' + list.length + ' records · latest 250</span></div><div id="admin-job-results"></div></section>';
  const draw = () => {
    const query = $("#admin-job-search").value.trim().toLowerCase();
    const status = $("#admin-job-status").value;
    const matches = list.filter((job) => {
      const searchText = [job.request?.title, job.request?.skillCategory, job.seeker?.email, job.provider?.email, job.id].join(" ").toLowerCase();
      return (!query || searchText.includes(query)) && (!status || job.status === status);
    });
    $("#admin-job-results").innerHTML = matches.length ? matches.map((job) => {
      const transactions = (job.financialTransactions || []).map((item) =>
        '<span class="admin-financial-line">' + escapeHtml(item.transactionType.replaceAll("_", " ")) + ' · ' + escapeHtml(item.status) + ' · ' + escapeHtml(adminMoney(item.amount, item.currency)) + (String(item.mode).includes("SIMULATED") ? ' · SIMULATED' : '') + '</span>').join("");
      const providerRating = job.review ? 'Provider rating: ' + escapeHtml(job.review.platformRating) + '/5 platform · ' + escapeHtml(job.review.skillRating) + '/5 skill' : 'Provider rating outstanding';
      const seekerRating = job.seekerReview ? 'Seeker rating: ' + escapeHtml(job.seekerReview.rating) + '/5' : 'Seeker rating outstanding';
      return '<article class="application-row admin-job-card"><div class="admin-job-card-heading"><div><strong>' + escapeHtml(job.request?.title || job.request?.skillCategory || "Service job") + '</strong><div class="applicant-meta">' + escapeHtml(job.request?.skillCategory || "Uncategorised") + ' · ' + escapeHtml(job.id) + '</div></div><span class="status-pill">' + escapeHtml(job.status.replaceAll("_", " ")) + '</span></div>' +
        '<div class="admin-job-facts"><div><small>Seeker</small><strong>' + escapeHtml(job.seeker?.email || "Unavailable") + '</strong></div><div><small>Provider</small><strong>' + escapeHtml(job.provider?.email || "Not selected") + '</strong></div><div><small>Approved job amount</small><strong>' + escapeHtml(adminMoney(job.finalAmountDue)) + '</strong></div><div><small>Seeker payment</small><strong>' + escapeHtml(job.paymentStatus || "UNPAID") + '</strong></div><div><small>Provider payout</small><strong>' + escapeHtml(job.providerPayoutStatus || "NOT_SENT") + '</strong></div></div>' +
        '<div class="admin-job-timeline"><span>Provider arrived: ' + escapeHtml(adminJobDate(job.providerArrivedAt)) + '</span><span>Assessment: ' + escapeHtml(adminJobDate(job.assessmentCompletedAt)) + '</span><span>Estimate submitted: ' + escapeHtml(adminJobDate(job.estimateSubmittedAt)) + '</span><span>Estimate decided: ' + escapeHtml(adminJobDate(job.estimateDecidedAt)) + '</span><span>Final price approved: ' + escapeHtml(adminJobDate(job.finalApprovedAt)) + '</span><span>Work started: ' + escapeHtml(adminJobDate(job.workStartedAt)) + '</span><span>Work ended: ' + escapeHtml(adminJobDate(job.workEndedAt)) + '</span></div>' +
        (transactions ? '<div class="admin-financial-list"><strong>Recorded financial transactions</strong>' + transactions + '</div>' : '<p class="applicant-meta">No financial transaction records are attached to this job.</p>') +
        '<div class="admin-job-ratings"><span>' + providerRating + '</span><span>' + seekerRating + '</span></div>' +
        ((job.disputes || []).length ? '<div class="alert alert-error">Open dispute: ' + escapeHtml(job.disputes.map((d) => d.status).join(", ")) + '</div>' : '') + '</article>';
    }).join("") : '<div class="empty-state">No matching ' + (reviewsOnly ? 'reviewed jobs' : 'jobs') + ' found.</div>';
  };
  $("#admin-job-search").addEventListener("input", draw);
  $("#admin-job-status").addEventListener("change", draw);
  draw();
}
async function loadAdminJobs(reviewsOnly = false) {
  const root = $("#module-content");
  root.innerHTML = '<div class="loading-state">Loading live job records…</div>';
  try {
    const result = await request("/admin/marketplace/jobs");
    state.adminJobs = Array.isArray(result) ? result : [];
    renderAdminJobs(state.adminJobs, reviewsOnly);
  } catch (error) {
    root.innerHTML = '<section class="panel"><div class="alert alert-error">' + escapeHtml(error.message || "Could not load jobs.") + '</div><button class="button button-light" id="admin-jobs-retry">Retry</button></section>';
    $("#admin-jobs-retry")?.addEventListener("click", () => loadAdminJobs(reviewsOnly));
  }
}

async function loadAdminDisputes() {
  const root = $("#module-content");
  try {
    const disputes = await request("/admin/marketplace/disputes");
    if (!Array.isArray(disputes) || disputes.length === 0) {
      root.innerHTML = '<section class="panel"><div class="empty-state">No open job disputes. New cases will appear here when either party requests platform intervention.</div></section>';
      return;
    }
    root.innerHTML = disputes.map((dispute) => {
      const engagement = dispute.engagement || {};
      const requestInfo = engagement.request || {};
      const messages = (dispute.messages || []).map((message) => {
        const files = (message.evidenceAssets || []).map((asset) => '<button class="button button-light" data-dispute-evidence="' + escapeHtml(asset.id) + '">View evidence · ' + escapeHtml(asset.originalName) + '</button>').join("");
        return '<div class="dispute-message"><div class="muted">' + escapeHtml(message.author?.id || "Participant") + ' · ' + dateLabel(message.createdAt) + '</div><p>' + escapeHtml(message.body) + '</p><div class="dispute-evidence">' + files + '</div></div>';
      }).join("");
      const completion = (engagement.completionSubmissions || []).map((submission) => '<div class="dispute-message"><strong>Provider completion submission</strong><p>' + escapeHtml(submission.notes) + '</p>' + (submission.evidenceAssets || []).map((asset) => '<button class="button button-light" data-dispute-evidence="' + escapeHtml(asset.id) + '">View completion evidence · ' + escapeHtml(asset.originalName) + '</button>').join("") + '</div>').join("");
      return '<article class="panel dispute-case" data-dispute-card="' + escapeHtml(dispute.id) + '">' +
        '<div class="module-detail-heading"><strong>' + escapeHtml(requestInfo.title || "Job dispute") + '</strong><span class="status-pill">' + escapeHtml(dispute.status.replaceAll("_"," ")) + '</span></div>' +
        '<p class="muted">Case ' + escapeHtml(dispute.id) + ' · Opened ' + dateLabel(dispute.createdAt) + '</p>' +
        '<p>' + escapeHtml(dispute.reason) + '</p>' + completion + '<h3>Party responses and evidence</h3>' + messages +
        '<div class="module-integration-note"><strong>Staff resolution</strong><p>Review the approved scope, completion evidence and both parties’ submissions before deciding. Your decision and explanation are recorded in the audit log.</p>' +
        '<label>Outcome</label><select data-dispute-outcome><option value="PROVIDER">Provider’s completion is accepted</option><option value="SEEKER">Provider must correct the work</option><option value="CANCELLED">Cancel the engagement</option></select>' +
        '<label>Resolution explanation (minimum 20 characters)</label><textarea data-dispute-note rows="4" maxlength="2000" placeholder="Explain the evidence considered and why this outcome is fair."></textarea>' +
        '<button class="button button-primary" data-resolve-dispute="' + escapeHtml(dispute.id) + '">Record resolution</button></div></article>';
    }).join("");
  } catch (error) {
    root.innerHTML = '<section class="panel"><div class="alert alert-error">' + escapeHtml(error.message || "Could not load disputes.") + '</div><button class="button button-light" id="disputes-retry">Retry</button></section>';
    $("#disputes-retry")?.addEventListener("click", loadAdminDisputes);
  }
}

async function resolveAdminDispute(disputeId, button) {
  const card = button.closest("[data-dispute-card]");
  const outcome = card.querySelector("[data-dispute-outcome]").value;
  const note = card.querySelector("[data-dispute-note]").value.trim();
  if (note.length < 20) { toast("Add a reasoned resolution of at least 20 characters."); return; }
  button.disabled = true;
  try {
    await request("/admin/marketplace/disputes/" + encodeURIComponent(disputeId) + "/resolve", { method: "POST", body: JSON.stringify({ outcome, note }) });
    toast("Dispute resolved. Both parties have been notified and the decision audited.");
    await loadAdminDisputes();
  } catch (error) { toast(error.message || "Could not resolve dispute."); button.disabled = false; }
}

function renderMetrics() {
  $("#metric-pending").textContent = String(state.identityCases?.length ?? 0);
  $("#metric-review").textContent = String(state.skillReviews?.length ?? 0);
  const metrics = state.dashboardMetrics || {};
  const values = {
    "#metric-active-providers": metrics.activeProviders,
    "#metric-active-seekers": metrics.activeSeekers,
    "#metric-in-progress": metrics.jobsInProgress,
    "#metric-completed": metrics.completedJobs,
    "#metric-scheduled": metrics.scheduledJobs,
    "#metric-pending-jobs": metrics.pendingJobs,
    "#metric-assessment-pending": metrics.assessmentsPending,
    "#metric-estimates-pending": metrics.estimatesPending,
    "#metric-completion-pending": metrics.completionPending,
    "#metric-open-disputes": metrics.openDisputes,
    "#metric-payment-pending": metrics.completedPaymentPending,
    "#metric-payments-successful": metrics.successfulPayFastPayments,
    "#metric-payouts-pending": metrics.pendingProviderPayouts,
    "#metric-simulated-payments": metrics.simulatedPayments,
    "#metric-ratings-pending": metrics.jobsAwaitingRatings,
  };
  Object.entries(values).forEach(([selector, value]) => {
    const node = $(selector);
    if (node) node.textContent = Number.isFinite(value) ? value.toLocaleString("en-ZA") : "—";
  });
  const completedValue = $("#metric-completed-value");
  if (completedValue) completedValue.textContent = Number.isFinite(metrics.completedJobValue)
    ? new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 2 }).format(metrics.completedJobValue)
    : "—";
}
function renderStaffMembers() {
  const list = $("#staff-list");
  if (!state.staffMembers.length) { list.innerHTML = '<div class="empty-state">No staff memberships found.</div>'; return; }
  const labels = { PROVIDER_REVIEWER: "Skills Reviewer", IDENTITY_REVIEWER: "Identity Reviewer", SUPPORT_AGENT: "Support Agent", FINANCE_OFFICER: "Finance Officer", FRAUD_OFFICER: "Fraud Officer", ADMIN: "Administrator", SUPER_ADMIN: "Super Administrator" };
  list.innerHTML = state.staffMembers.map((member) => {
    const email = escapeHtml(member.user?.email || "Staff account");
    const id = escapeHtml(member.user?.id || "");
    const locked = member.role === "SUPER_ADMIN";
    return '<article class="application-row"><div class="applicant-main"><div class="applicant-avatar">' + escapeHtml(initials(email)) + '</div><div class="applicant-copy"><strong>' + email + '</strong><span>' + escapeHtml(labels[member.role] || member.role) + '</span></div></div><div class="applicant-actions"><select aria-label="Staff role" data-staff-role="' + id + '" ' + (locked ? "disabled" : "") + '><option value="PROVIDER_REVIEWER" ' + (member.role === "PROVIDER_REVIEWER" ? "selected" : "") + '>Skills Reviewer</option><option value="IDENTITY_REVIEWER" ' + (member.role === "IDENTITY_REVIEWER" ? "selected" : "") + '>Identity Reviewer</option><option value="SUPPORT_AGENT" ' + (member.role === "SUPPORT_AGENT" ? "selected" : "") + '>Support Agent</option><option value="FINANCE_OFFICER" ' + (member.role === "FINANCE_OFFICER" ? "selected" : "") + '>Finance Officer</option><option value="FRAUD_OFFICER" ' + (member.role === "FRAUD_OFFICER" ? "selected" : "") + '>Fraud Officer</option><option value="ADMIN" ' + (member.role === "ADMIN" ? "selected" : "") + '>Administrator</option></select><button class="button button-light" data-staff-toggle="' + id + '" data-active="' + member.isActive + '" ' + (locked ? "disabled" : "") + '>' + (member.isActive ? "Suspend" : "Reactivate") + '</button><span class="status-pill">' + (member.isActive ? "Active" : "Suspended") + '</span></div></article>';
  }).join("");
}
async function loadStaffMembers() {
  const error = $("#staff-error"); hide(error);
  try { const result = await request("/admin/staff"); state.staffMembers = Array.isArray(result) ? result : []; renderStaffMembers(); }
  catch (e) { error.textContent = e.message; show(error); }
}
async function createStaffMember(event) {
  event.preventDefault(); const button = $("#staff-create-form button[type=submit]"); button.disabled = true;
  try { await request("/admin/staff", { method: "POST", body: JSON.stringify({ email: $("#staff-new-email").value.trim(), role: $("#staff-new-role").value }) }); $("#staff-create-form").reset(); toast("Staff member added."); await loadStaffMembers(); }
  catch (e) { const error = $("#staff-error"); error.textContent = e.message; show(error); }
  finally { button.disabled = false; }
}
async function updateStaffMember(userId, patch) {
  try { await request("/admin/staff/" + encodeURIComponent(userId), { method: "PATCH", body: JSON.stringify(patch) }); toast("Staff permissions updated."); await loadStaffMembers(); }
  catch (e) { const error = $("#staff-error"); error.textContent = e.message; show(error); await loadStaffMembers(); }
}
async function probeAdminPermission(path){try{await request(path);return true;}catch(e){if(e.status===403||e.status===404)return false;throw e;}}
async function loadAdminPermissions(){
 const routes={
  identity:"/admin/identity-reviews",
  skills:"/admin/skill-reviews",
  accounts:"/admin/accounts",
  staff:"/admin/staff",
  dashboard:"/admin/dashboard/metrics",
  jobs:"/admin/marketplace/jobs",
  disputes:"/admin/marketplace/disputes",
  support:"/admin/support/tickets",
  providers:"/admin/platform-data/providers",
  seekers:"/admin/platform-data/seekers",
  requests:"/admin/platform-data/requests",
  transactions:"/admin/platform-data/transactions",
  payouts:"/admin/platform-data/payouts",
  notifications:"/admin/platform-data/notifications",
  audit:"/admin/platform-data/audit",
  reviews:"/admin/platform-data/reviews",
  media:"/admin/platform-data/media"
 };
 const entries=Object.entries(routes);
 const results=await Promise.all(entries.map(async([key,path])=>[key,await probeAdminPermission(path)]));
 state.adminPermissions=Object.fromEntries(results);
 const pageKeys=["overview","providers","seekers","requests","accounts","jobs","identity","skills","disputes","fraud","reviews","transactions","commissions","payouts","support","media","notifications","reports","audit","staff","settings"];
 for(const page of pageKeys){
  const permissionKey=page==="overview"?"dashboard":page;
  const nav=document.querySelector('.nav-item[data-page="'+page+'"]');
  const allowed=Boolean(state.adminPermissions[permissionKey]);
  if(nav)allowed?show(nav):hide(nav);
 }
 return state.adminPermissions;
}
function firstPermittedAdminPage(){
 if(state.adminPermissions?.dashboard)return "overview";
 return ["disputes","support","identity","skills","accounts","jobs","providers","seekers","requests","transactions","payouts","notifications","audit","reviews","media","staff"]
  .find(page=>state.adminPermissions?.[page])||null;
}
async function loadSupportTickets(){
 const root=$("#module-content");root.innerHTML='<div class="loading-state">Loading support tickets…</div>';
 try{const [tickets,assignees]=await Promise.all([request("/admin/support/tickets"),request("/admin/support/assignees")]);state.supportTickets=tickets;state.supportAssignees=Array.isArray(assignees)?assignees:[];renderSupportWorkspace();}
 catch(error){root.innerHTML='<div class="alert alert-error">'+escapeHtml(error.message||"Support tickets could not be loaded.")+'</div>';}
}
function renderSupportWorkspace(){
 const root=$("#module-content"),tickets=state.supportTickets||[],active=state.activeSupportTicket;
 const statusOptions=["OPEN","IN_PROGRESS","WAITING_ON_CUSTOMER","RESOLVED","CLOSED"],priorityOptions=["LOW","NORMAL","HIGH","URGENT"];
 const optionList=(values,current)=>values.map(value=>'<option value="'+value+'" '+(value===current?"selected":"")+'>'+value.replaceAll("_"," ")+'</option>').join("");
 const assigneeOptions='<option value="">Unassigned</option>'+(state.supportAssignees||[]).map(member=>{const user=member.user||{};const label=(user.email||"Staff account")+" · "+String(member.role||"").replaceAll("_"," ");return '<option value="'+escapeHtml(user.id||"")+'" '+(user.id===active?.assigneeId?"selected":"")+'>'+escapeHtml(label)+'</option>';}).join("");
 const list=tickets.length?tickets.map(ticket=>'<button type="button" class="panel" data-support-open="'+escapeHtml(ticket.id)+'" style="display:block;width:100%;text-align:left;margin-bottom:10px"><strong>'+escapeHtml(ticket.subject)+'</strong><p>'+escapeHtml(ticket.customer?.email||"Customer")+' · '+escapeHtml(ticket.category)+'</p><span class="status-pill">'+escapeHtml(ticket.status.replaceAll("_"," "))+'</span> <span class="status-pill">'+escapeHtml(ticket.priority)+'</span><p class="muted">Updated '+escapeHtml(dateLabel(ticket.updatedAt))+' · '+(ticket.assignee?.email?escapeHtml(ticket.assignee.email):"Unassigned")+'</p></button>').join(""):'<div class="empty-state">No support tickets yet.</div>';
 const conversation=active?(active.messages||[]).map(message=>'<article class="panel"><strong>'+escapeHtml(message.sender?.email||"Account")+'</strong> <span class="muted">'+escapeHtml(dateLabel(message.createdAt))+'</span><p>'+escapeHtml(message.body)+'</p>'+(message.staffOnly?'<span class="status-pill">Internal note</span>':"")+'</article>').join(""):'<div class="empty-state">Select a ticket to view its conversation.</div>';
 root.innerHTML='<div class="panel"><div class="section-heading"><div><h2>Support queue</h2><p>Customer issues and operational follow-up.</p></div><button class="button button-light" data-support-refresh>↻ Refresh</button></div><div style="display:flex;gap:10px;flex-wrap:wrap;margin:12px 0"><select id="support-status-filter"><option value="">All statuses</option>'+optionList(statusOptions,"")+'</select><select id="support-priority-filter"><option value="">All priorities</option>'+optionList(priorityOptions,"")+'</select><label><input id="support-mine-filter" type="checkbox"> Assigned to me</label><button class="button button-light" data-support-filter>Apply</button></div>'+list+'</div>'+(active?'<div class="panel" style="margin-top:16px"><h2>'+escapeHtml(active.subject)+'</h2><p>'+escapeHtml(active.customer?.email||"Customer")+' · '+escapeHtml(active.category)+'</p><div style="display:flex;gap:10px;flex-wrap:wrap"><label>Status <select id="support-ticket-status">'+optionList(statusOptions,active.status)+'</select></label><label>Priority <select id="support-ticket-priority">'+optionList(priorityOptions,active.priority)+'</select></label><button class="button button-light" data-support-save>Save changes</button><label>Assigned agent <select id="support-ticket-assignee">'+assigneeOptions+'</select></label><button class="button button-light" data-support-assign>Save assignment</button></div><div style="display:grid;gap:8px;margin-top:16px">'+conversation+'</div><form id="support-reply-form" style="margin-top:16px"><label for="support-reply">Reply to customer</label><textarea id="support-reply" minlength="1" maxlength="4000" required rows="4"></textarea><div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px"><button class="button button-primary" type="submit">Send reply</button><button class="button button-light" type="button" data-support-internal>Add internal note</button></div></form></div>':"");
}
async function openSupportTicket(id){
 try{state.activeSupportTicket=await request("/admin/support/tickets/"+encodeURIComponent(id));renderSupportWorkspace();}
 catch(error){toast(error.message||"Could not open support ticket.");}
}
async function filterSupportTickets(){
 const activeId=state.activeSupportTicket?.id;
 const status=$("#support-status-filter")?.value||"",priority=$("#support-priority-filter")?.value||"",mine=$("#support-mine-filter")?.checked;
 const query=new URLSearchParams();if(status)query.set("status",status);if(priority)query.set("priority",priority);if(mine)query.set("assignedToMe","true");
 try{state.supportTickets=await request("/admin/support/tickets"+(query.size?"?"+query.toString():""));state.activeSupportTicket=activeId?await request("/admin/support/tickets/"+encodeURIComponent(activeId)):null;renderSupportWorkspace();}
 catch(error){toast(error.message||"Could not filter support tickets.");}
}
async function saveSupportTicket(){
 const active=state.activeSupportTicket;if(!active)return;
 try{await request("/admin/support/tickets/"+encodeURIComponent(active.id),{method:"PATCH",body:JSON.stringify({status:$("#support-ticket-status").value,priority:$("#support-ticket-priority").value})});state.activeSupportTicket=await request("/admin/support/tickets/"+encodeURIComponent(active.id));await filterSupportTickets();toast("Support ticket updated.");}
 catch(error){toast(error.message||"Could not update support ticket.");}
}
async function assignSupportTicket(){
 const active=state.activeSupportTicket;if(!active)return;
 const assigneeId=$("#support-ticket-assignee")?.value||null;
 try{await request("/admin/support/tickets/"+encodeURIComponent(active.id)+"/assignment",{method:"PATCH",body:JSON.stringify({assigneeId})});state.activeSupportTicket=await request("/admin/support/tickets/"+encodeURIComponent(active.id));await filterSupportTickets();toast(assigneeId?"Ticket assignment saved.":"Ticket unassigned.");}
 catch(error){toast(error.message||"Could not assign support ticket.");}
}
async function sendSupportReply(staffOnly=false){
 const active=state.activeSupportTicket,field=$("#support-reply");if(!active||!field?.value.trim())return;
 try{state.activeSupportTicket=await request("/admin/support/tickets/"+encodeURIComponent(active.id)+"/messages",{method:"POST",body:JSON.stringify({body:field.value.trim(),...(staffOnly?{staffOnly:true}:{})})});renderSupportWorkspace();toast(staffOnly?"Internal note added.":"Reply sent to customer.");}
 catch(error){toast(error.message||"Could not send support message.");}
}
function renderIdentityQueue(){
 const list=$("#identity-list");if(!state.identityCases.length){list.innerHTML='<div class="empty-state">No identity verification cases are awaiting review.</div>';return;}
 list.innerHTML=state.identityCases.map(item=>'<article class="application-row"><div class="applicant-main"><div class="applicant-avatar">'+escapeHtml(initials(item.user?.email))+'</div><div class="applicant-copy"><strong>'+escapeHtml(item.user?.email||"Account")+'</strong><span>Identity: '+escapeHtml(item.user?.identityVerification||item.status)+'</span><div class="applicant-meta">Submitted '+escapeHtml(dateLabel(item.submittedAt))+'</div></div></div><div class="applicant-actions"><span class="status-pill">'+escapeHtml(item.status.replaceAll("_"," "))+'</span><button class="button button-light" data-review-type="identity" data-review-id="'+escapeHtml(item.id)+'">Review identity →</button></div></article>').join("");
}
function renderSkillQueue(){
 const list=$("#skills-list");if(!state.skillReviews.length){list.innerHTML='<div class="empty-state">No individual skills are awaiting review.</div>';return;}
 list.innerHTML=state.skillReviews.map(item=>'<article class="application-row"><div class="applicant-main"><div class="applicant-avatar">'+escapeHtml(initials(item.category))+'</div><div class="applicant-copy"><strong>'+escapeHtml(item.category)+'</strong><span>'+escapeHtml(item.user?.email||"Account")+'</span><div class="applicant-meta">Identity: '+escapeHtml(item.user?.identityVerification||"UNKNOWN")+' · Submitted '+escapeHtml(dateLabel(item.submittedAt))+'</div></div></div><div class="applicant-actions"><span class="status-pill">'+escapeHtml(item.status)+'</span><button class="button button-light" data-review-type="skill" data-review-id="'+escapeHtml(item.id)+'">Review skill →</button></div></article>').join("");
}
async function loadIdentityQueue(){
 hide($("#identity-error"));$("#identity-list").innerHTML='<div class="loading-state">Loading identity reviews…</div>';
 try{const rows=await request("/admin/identity-reviews");state.identityCases=Array.isArray(rows)?rows:[];renderIdentityQueue();$("#nav-identity-count").textContent=String(state.identityCases.length);$("#metric-pending").textContent=String(state.identityCases.length);}
 catch(e){$("#identity-list").innerHTML="";$("#identity-error").textContent=e.message;show($("#identity-error"));}
}
async function loadSkillQueue(){
 hide($("#skills-error"));$("#skills-list").innerHTML='<div class="loading-state">Loading skills…</div>';
 try{const rows=await request("/admin/skill-reviews");state.skillReviews=Array.isArray(rows)?rows:[];renderSkillQueue();$("#nav-skills-count").textContent=String(state.skillReviews.length);$("#metric-review").textContent=String(state.skillReviews.length);}
 catch(e){$("#skills-list").innerHTML="";$("#skills-error").textContent=e.message;show($("#skills-error"));}
}
function renderAdminAccounts(){
 const list=$("#accounts-list");if(!state.accounts.length){list.innerHTML='<div class="empty-state">No accounts found.</div>';return;}
 list.innerHTML=state.accounts.map(a=>{
  const modes=(Array.isArray(a.mode)?a.mode:[]).map(mode=>'<span class="status-pill">'+escapeHtml(mode)+'</span>').join(" ")||"—";
  const skills=(a.skills||[]).map(s=>'<div class="account-skill"><span>'+escapeHtml(s.name)+'</span><span class="status-pill">'+escapeHtml(s.status)+'</span>'+(s.reason?'<small>'+escapeHtml(s.reason)+'</small>':"")+'</div>').join("")||'<span class="applicant-meta">No skills recorded</span>';
  const ready=a.identity?.status==="VERIFIED"&&(a.skills||[]).some(s=>s.status==="APPROVED");
  return '<article class="application-row account-row"><div class="applicant-main"><div class="applicant-avatar">'+escapeHtml(initials(a.email))+'</div><div class="applicant-copy"><strong>'+escapeHtml(a.email)+'</strong><span>Mode: '+modes+'</span><div class="applicant-meta">Identity: '+escapeHtml(a.identity?.status||"NOT_STARTED")+(a.identity?.reason?" · "+escapeHtml(a.identity.reason):"")+'</div><div class="applicant-meta">Seeker access: '+escapeHtml(a.seekerRoleStatus||"UNKNOWN")+' · Provider role: '+escapeHtml(a.providerRoleStatus||"UNKNOWN")+'</div><div class="account-skills"><strong>Skills</strong>'+skills+'</div><div class="applicant-meta">Provider access: '+(ready?"Available":"Not yet available")+' — verified identity and at least one approved skill</div></div></div></article>';
 }).join("");
}
async function loadAdminAccounts(){
 hide($("#accounts-error"));$("#accounts-list").innerHTML='<div class="loading-state">Loading accounts…</div>';
 try{const rows=await request("/admin/accounts");state.accounts=Array.isArray(rows)?rows:[];renderAdminAccounts();}
 catch(e){$("#accounts-list").innerHTML="";$("#accounts-error").textContent=e.message;show($("#accounts-error"));}
}
function openSeparateReview(type,id){
 const item=(type==="identity"?state.identityCases:state.skillReviews).find(x=>x.id===id);if(!item)return;
 $("#decision-form").reset();$("#decision-form").dataset.type=type;$("#decision-form").dataset.id=id;$("#decision-reason").value="";$("#decision-reason").setCustomValidity("");hide($("#decision-error"));
 if(type==="identity"){
  $("#review-title").textContent="Review identity documents";$("#review-subtitle").textContent=(item.user?.email||"Account")+" · Submitted "+dateLabel(item.submittedAt);
  const labels={ID_DOCUMENT_FRONT:"Smart ID — front",ID_DOCUMENT_BACK:"Smart ID — back",ID_BOOK_PAGE_1:"Green ID book — details page",ID_BOOK_PAGE_2:"Green ID book — second page",ID_SELFIE:"Live selfie"};
  $("#review-details").innerHTML='<div class="evidence-grid">'+Object.entries(labels).map(([key,label])=>{const documentUrl=safeExternalUrl(item.documents?.[key]);return documentUrl?'<div class="evidence-item"><span>'+escapeHtml(label)+'</span><a href="'+escapeHtml(documentUrl)+'" target="_blank" rel="noopener noreferrer"><img src="'+escapeHtml(documentUrl)+'" alt="'+escapeHtml(label)+'" loading="lazy"></a></div>':'<div class="evidence-item evidence-missing"><span>'+escapeHtml(label)+'</span><small>Not available or invalid link</small></div>';}).join("")+'</div>';
  $("#approve-application").textContent="Verify identity";$("#reject-application").textContent="Reject identity";$("#approve-application").disabled=false;
 }else{
  const d=item.details&&typeof item.details==="object"?item.details:{},q=Array.isArray(d.licencesQualifications)?d.licencesQualifications:[],p=Array.isArray(d.portfolio)?d.portfolio:[];
  const reviewQualifications=q.map(x=>({...x}));
  const isPassengerEhailling=String(item.category||"").toLocaleLowerCase()==="driving"&&d.drivingServiceType==="PASSENGER_E_HAILING";
  if(isPassengerEhailling){
   const expectedDocuments=[
    {name:"Driver's Licence",aliases:["drivers licence","driving licence","driver licence"],required:true},
    {name:"Professional Driving Permit (PrDP)",aliases:["professional driving permit","professional driving permit prdp","prdp"],required:true},
    {name:"Medical Certificate",aliases:["medical certificate"],required:false},
    {name:"Vehicle operating licence",aliases:["vehicle operating licence","operating licence","operating license","vehicle operating license"],required:true},
    {name:"Vehicle licence disc",aliases:["vehicle licence disc","vehicle license disc","licence disc","license disc"],required:true}
   ];
   const normalizeEvidenceName=value=>String(value||"").toLocaleLowerCase("en-ZA").replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
   expectedDocuments.forEach(expected=>{
    const match=reviewQualifications.find(x=>{const normalized=normalizeEvidenceName(x.name);return expected.aliases.some(alias=>normalized===alias||normalized.includes(alias));});
    if(match){match.requiredEvidence=expected.required;match.optionalEvidence=!expected.required;}
    else reviewQualifications.push({name:expected.name,attachmentUrl:"",hasExpiryDate:false,requiredEvidence:expected.required,optionalEvidence:!expected.required});
   });
  }
  const missingRequiredEvidence=reviewQualifications.some(x=>x.requiredEvidence===true&&!String(x.attachmentUrl||"").trim());
  $("#review-title").textContent=item.category;$("#review-subtitle").textContent=(item.user?.email||"Account")+" · Identity status: "+(item.user?.identityVerification||"UNKNOWN");
  const evidence=(assetId,label)=>{const url=safeExternalUrl(item.providerEvidence?.[assetId]);return url?'<a class="evidence-link" href="'+escapeHtml(url)+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(label)+' — view attachment</a>':'<span class="evidence-unavailable">'+escapeHtml(label)+' — attachment unavailable</span>';};
  const drivingDetails=String(item.category||"").toLocaleLowerCase()==="driving"?'<section class="detail-block"><h3>Driving service and vehicle</h3><p>Service type: '+escapeHtml(d.drivingServiceType||"Not selected")+"</p><p>Vehicle: "+escapeHtml([d.vehicleMake,d.vehicleModel,d.vehicleYear].filter(Boolean).join(" ")||"Not supplied")+"</p><p>Registration: "+escapeHtml(d.vehicleRegistration||"Not supplied")+"</p><p>Passenger capacity: "+escapeHtml(d.passengerCapacity||"Not supplied")+"</p></section>":"";
  const regulatory=item.regulatoryReview&&item.regulatoryReview.reviewRequired?'<section class="detail-block"><h3>Regulatory verification</h3><p>'+escapeHtml(item.regulatoryReview.authority||"Relevant regulator")+'</p><p>'+escapeHtml(item.regulatoryReview.scopeNote||"Confirm the legal requirements for the exact service scope.")+'</p><p>Check the applicable evidence against the attached documents:</p><ul>'+(item.regulatoryReview.evidenceToCheck||[]).map((label,index)=>{const optional=/\(optional\)|where applicable|where required|if applicable/i.test(label);return '<li><label><input type="checkbox" data-regulatory-evidence="'+index+'" '+(optional?'data-regulatory-optional="true"':'')+'> '+escapeHtml(label)+(optional?' <em>(not required for approval unless applicable)</em>':'')+'</label></li>';}).join("")+'</ul><p><label><input type="checkbox" data-regulatory-verified> I confirm I checked the applicable registration, validity and scope before approving this skill.</label></p></section>':"";
  $("#review-details").innerHTML='<section class="detail-block"><h3>Skill overview</h3><p>'+escapeHtml(d.description||"No description supplied")+'</p><p>Experience: '+escapeHtml(d.yearsOfExperience??"Not supplied")+'</p></section>'+drivingDetails+'<section class="detail-block"><h3>Qualifications and licences</h3>'+(reviewQualifications.length?'<div class="qualification-review-list">'+reviewQualifications.map((x,index)=>{const hasAttachment=Boolean(String(x.attachmentUrl||"").trim());const declaredExpiry=x.hasExpiryDate===true||(x.hasExpiryDate===undefined&&Boolean(x.expiryDate));const expiry=hasAttachment?(declaredExpiry?(x.expiryDate?qualificationExpiry(x.expiryDate):{label:"Expiry date missing",status:"Missing date",className:"date-unknown"}):{label:"User declared no expiry date",status:"Verify against document",className:"date-unknown"}):{label:"Not assessed",status:"No attachment",className:"date-unknown"};const optionalQualification=String(x.name||"").trim().toLocaleLowerCase("en-ZA")==="medical certificate";const expiryInvalid=!optionalQualification&&hasAttachment&&declaredExpiry&&(expiry.daysRemaining!==null?expiry.daysRemaining<0:expiry.className==="date-unknown");return '<article class="qualification-review-item" '+(expiryInvalid?'data-expiry-invalid="true"':"")+(x.requiredEvidence===true&&!hasAttachment?' data-required-evidence-missing="true"':"")+'><div class="qualification-review-heading"><strong>'+escapeHtml(x.name||"Qualification")+'</strong>'+(hasAttachment?'<span class="qualification-expiry-status '+expiry.className+'">'+escapeHtml(expiry.status)+'</span>':x.requiredEvidence===true?'<span class="qualification-expiry-status date-unknown">Required — missing</span>':x.optionalEvidence===true?'<span class="qualification-expiry-status no-expiry">Optional — not supplied</span>':'')+'</div>'+(hasAttachment?'<div class="qualification-expiry-date"><span>Expiry date</span><strong>'+escapeHtml(expiry.label)+'</strong></div>':'')+(!hasAttachment?'':!declaredExpiry?'<p class="no-expiry-verification"><label><input type="checkbox" data-no-expiry-verified="'+index+'"> I checked the uploaded document and confirm it has no expiry date.</label></p>':"")+'<div class="qualification-review-evidence">'+(hasAttachment?evidence(x.attachmentUrl,"View supporting document"):"Awaiting upload")+'</div></article>';}).join("")+'</div>':"<p>None supplied.</p>")+'</section>'+regulatory+'<section class="detail-block"><h3>Portfolio and work examples</h3>'+(p.length?p.map(x=>'<div class="portfolio-review"><strong>'+escapeHtml(x.title||"Work example")+'</strong><p>'+escapeHtml(x.description||"")+'</p>'+(Array.isArray(x.imageUrls)&&x.imageUrls.length?'<div class="evidence-grid">'+x.imageUrls.map((assetId,index)=>{const url=safeExternalUrl(item.providerEvidence?.[assetId]);return url?'<div class="evidence-item"><span>Work image '+(index+1)+'</span><a href="'+escapeHtml(url)+'" target="_blank" rel="noopener noreferrer"><img src="'+escapeHtml(url)+'" alt="Portfolio work image '+(index+1)+'" loading="lazy"></a></div>':'<span class="evidence-unavailable">Work image unavailable</span>';}).join("")+'</div>':"")+(safeExternalUrl(x.linkUrl)?'<p><a href="'+escapeHtml(safeExternalUrl(x.linkUrl))+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(x.linkTitle||x.linkUrl)+'</a></p>':"")+'</div>').join(""):"<p>None supplied.</p>")+'</section>';
  $("#approve-application").textContent="Approve skill";$("#reject-application").textContent="Reject skill";$("#approve-application").disabled=item.user?.identityVerification!=="VERIFIED"||missingRequiredEvidence;
  if(item.user?.identityVerification!=="VERIFIED") $("#review-details").insertAdjacentHTML("beforeend",'<p class="detail-block" role="status">Identity must be verified before this skill can be approved.</p>');
 }
 show($("#review-modal"));
}
async function decideSeparateReview(decision){
 const type=$("#decision-form").dataset.type,id=$("#decision-form").dataset.id,reason=$("#decision-reason").value.trim(),error=$("#decision-error");hide(error);
 if(decision==="REJECTED"&&reason.length<5){error.textContent="A rejection reason of at least five characters is required.";show(error);return;}
 const buttons=[$("#approve-application"),$("#reject-application")];buttons.forEach(b=>b.disabled=true);
 try{
  const path=type==="identity"?"/admin/identity-reviews/"+encodeURIComponent(id)+"/decision":"/admin/skill-reviews/"+encodeURIComponent(id)+"/decision";
  const regulatoryChecks=[...$("#review-details").querySelectorAll("[data-regulatory-evidence]")];
  const regulatoryVerified=Boolean($("#review-details").querySelector("[data-regulatory-verified]")?.checked);
  const noExpiryChecks=[...$("#review-details").querySelectorAll("[data-no-expiry-verified]")];
  const invalidExpiryDocuments=[...$("#review-details").querySelectorAll("[data-expiry-invalid]")];
  if(type==="skill"&&decision==="APPROVED"&&$("#review-details").querySelector("[data-required-evidence-missing]")){throw new Error("Upload every required document for this Driving service before approving the skill. Missing documents are marked Awaiting upload.");}
  if(type==="skill"&&decision==="APPROVED"&&invalidExpiryDocuments.length){throw new Error("This submission contains an expired document or a declared expiry date that is missing or unreadable. Reject it and request corrected evidence.");}
  if(type==="skill"&&decision==="APPROVED"&&noExpiryChecks.some(input=>!input.checked)){throw new Error("Verify every document declared as having no expiry date. If a document shows an expiry date, reject the submission and ask the Provider to correct it.");}
  const requiredRegulatoryChecks=regulatoryChecks.filter(input=>input.dataset.regulatoryOptional!=="true");
  if(type==="skill"&&decision==="APPROVED"&&requiredRegulatoryChecks.length&&(!requiredRegulatoryChecks.every(input=>input.checked)||!regulatoryVerified)){throw new Error("Complete every required regulatory evidence check and confirm the registration scope before approving this skill.");}
  await request(path,{method:"POST",body:JSON.stringify({decision,reason,regulatoryVerified})});hide($("#review-modal"));toast(type==="identity"?(decision==="APPROVED"?"Identity verified.":"Identity rejected."):(decision==="APPROVED"?"Skill approved.":"Skill rejected."));
  const refreshes=[];if(state.adminPermissions?.identity)refreshes.push(loadIdentityQueue());if(state.adminPermissions?.skills)refreshes.push(loadSkillQueue());if(state.adminPermissions?.accounts)refreshes.push(loadAdminAccounts());await Promise.all(refreshes);
 }catch(e){error.textContent=e.message;show(error);}finally{buttons.forEach(b=>b.disabled=false);}
}
function setPage(page){
 if(state.adminPermissions&&page!=="overview"&&!state.adminPermissions[page]){toast("Your staff role does not have access to this area.");return;}
 if(state.adminPermissions&&page==="overview"&&!state.adminPermissions.dashboard){toast("Your staff role does not have dashboard access.");return;}
 state.currentPage=page;
 ["overview-page","staff-page","module-page","identity-page","skills-page","accounts-page"].forEach(id=>hide($("#"+id)));
 if(page==="overview")show($("#overview-page"));else if(page==="identity"){show($("#identity-page"));void loadIdentityQueue();}
 else if(page==="skills"){show($("#skills-page"));void loadSkillQueue();}else if(page==="accounts"){show($("#accounts-page"));void loadAdminAccounts();}
 else if(page==="staff"){show($("#staff-page"));void loadStaffMembers();}else if(page==="support"){show($("#module-page"));$("#module-eyebrow").textContent=moduleDefinitions.support.group;$("#module-title").textContent=moduleDefinitions.support.title+".";$("#module-description").textContent=moduleDefinitions.support.description;$("#module-status").textContent="Live API";void loadSupportTickets();}else if(moduleDefinitions[page]){show($("#module-page"));renderModulePage(page);}
 document.querySelectorAll(".nav-item").forEach(item=>item.classList.toggle("active",item.dataset.page===page));
 $("#breadcrumb").textContent=({overview:"Dashboard",identity:"Identity verification",skills:"Skills review",accounts:"Accounts",staff:"Staff & permissions"})[page]||moduleDefinitions[page]?.title||"Overview";
}
async function login(event){
 event.preventDefault();const box=$("#login-error");hide(box);
 const button=$("#login-form button[type=submit]");button.disabled=true;button.textContent="Signing in…";
 try{
  const result=await request("/auth/login",{method:"POST",body:JSON.stringify({email:$("#email").value.trim(),password:$("#password").value})});
  state.accessToken=result.accessToken;state.refreshToken=result.refreshToken;state.staff=await request("/auth/me");
  $("#staff-email").textContent=state.staff.email||"Staff account";$("#staff-avatar").textContent=initials(state.staff.email);
  $("#today-date").textContent=new Intl.DateTimeFormat("en-ZA",{dateStyle:"full"}).format(new Date());hide($("#login-view"));show($("#app-view"));
  await loadAdminPermissions();
  const landingPage=firstPermittedAdminPage();
  if(!landingPage)throw new Error("This account does not have an active AnySkill staff permission. Contact the Super Administrator.");
  setPage(landingPage);
  if(state.adminPermissions.dashboard)await loadDashboardMetrics();
  if(state.adminPermissions.identity)void loadIdentityQueue();if(state.adminPermissions.skills)void loadSkillQueue();
 }catch(e){
  box.textContent=e.message||"Sign-in failed. Check your credentials or contact the administrator.";
  show(box);hide($("#app-view"));show($("#login-view"));
  state.accessToken="";state.refreshToken="";state.staff=null;state.adminPermissions=null;
 }
 finally{button.disabled=false;button.innerHTML='Sign in securely <span>→</span>';}
}

async function loadDashboardMetrics(){
 if(!state.adminPermissions?.dashboard){state.dashboardMetrics=null;renderMetrics();return;}
 try{state.dashboardMetrics=await request("/admin/dashboard/metrics");renderMetrics();}
 catch(error){state.dashboardMetrics=null;renderMetrics();toast("Marketplace metrics unavailable: "+(error.message||"check dashboard access"));}
}
$("#login-form").addEventListener("submit",login);
$("#logout-button").addEventListener("click",()=>signOut());
$("#refresh-button").addEventListener("click",async()=>{if(platformDataSections.has(state.currentPage))await loadPlatformData(state.currentPage);else if(state.currentPage==="jobs")await loadAdminJobs(false);else if(state.currentPage==="disputes")await loadAdminDisputes();else if(state.currentPage==="accounts")await loadAdminAccounts();else if(state.currentPage==="identity")await loadIdentityQueue();else if(state.currentPage==="skills")await loadSkillQueue();else if(state.currentPage==="support")await loadSupportTickets();else await loadDashboardMetrics();toast("Live data refreshed.");});
document.querySelectorAll(".nav-item").forEach(item=>item.addEventListener("click",()=>setPage(item.dataset.page)));
$("#module-content").addEventListener("click",event=>{
 const resolve=event.target.closest("[data-resolve-dispute]");
 if(resolve){void resolveAdminDispute(resolve.dataset.resolveDispute,resolve);return;}
 const evidence=event.target.closest("[data-dispute-evidence]");
 if(evidence){void request("/marketplace/media/"+encodeURIComponent(evidence.dataset.disputeEvidence)+"/url").then(result=>window.open(result.url,"_blank","noopener")).catch(error=>toast(error.message||"Could not open evidence."));}
});
document.querySelectorAll("[data-go]").forEach(item=>item.addEventListener("click",()=>setPage(item.dataset.go)));
$("#identity-refresh").addEventListener("click",loadIdentityQueue);
$("#skills-refresh").addEventListener("click",loadSkillQueue);
$("#accounts-refresh").addEventListener("click",loadAdminAccounts);
$("#identity-list").addEventListener("click",event=>{const b=event.target.closest("[data-review-type]");if(b)openSeparateReview("identity",b.dataset.reviewId);});
$("#skills-list").addEventListener("click",event=>{const b=event.target.closest("[data-review-type]");if(b)openSeparateReview("skill",b.dataset.reviewId);});
$("#staff-create-form").addEventListener("submit",createStaffMember);
$("#staff-refresh").addEventListener("click",loadStaffMembers);
$("#staff-list").addEventListener("change",event=>{const el=event.target.closest("[data-staff-role]");if(el)void updateStaffMember(el.dataset.staffRole,{role:el.value});});
$("#staff-list").addEventListener("click",event=>{const el=event.target.closest("[data-staff-toggle]");if(el)void updateStaffMember(el.dataset.staffToggle,{isActive:el.dataset.active!=="true"});});
$("#decision-form").addEventListener("submit",event=>{event.preventDefault();void decideSeparateReview("APPROVED");});
$("#reject-application").addEventListener("click",()=>void decideSeparateReview("REJECTED"));
$("#close-modal").addEventListener("click",()=>hide($("#review-modal")));
$("#review-modal").addEventListener("click",event=>{if(event.target===$("#review-modal"))hide($("#review-modal"));});
document.addEventListener("keydown",event=>{if(event.key==="Escape")hide($("#review-modal"));});
