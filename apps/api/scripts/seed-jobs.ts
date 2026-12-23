/**
 * Development seed: companies + jobs. DEVELOPMENT ONLY.
 *   cd apps/api && npm run seed:jobs      (reads MONGODB_URI from .dev.vars or env)
 *
 * Idempotent: companies and jobs are upserted by slug, so re-running updates
 * in place instead of duplicating. DEV-ONLY (Phase 7A-2): refuses any URI
 * whose host is not localhost/127.0.0.1 and any database name that does not
 * contain dev/test/e2e/scale - fixtures can never land in a hosted database.
 * Uses a placeholder owner user document (no fake Clerk accounts are created).
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MongoClient, type Db } from "mongodb";
import type { ApplicationDoc, AuditLogDoc, CompanyDoc, JobDoc, SalaryPeriod } from "@hirepulse/shared";
import { assertDevDatabase, DbGuardError } from "./lib/db-guard";

const DB_NAME = "hirepulse_dev";
const SEED_MARKER = "hirepulse-seed";

// ---------------------------------------------------------------------------
// Production guard
// ---------------------------------------------------------------------------
function assertNotProduction(): void {
  const isProd = process.env.NODE_ENV === "production" || process.env.HIREPULSE_ENV === "production";
  const explicitOverride = process.env.ALLOW_JOB_SEED === "true";
  if (isProd && !explicitOverride) {
    console.error(
      "Refusing to seed: NODE_ENV/HIREPULSE_ENV indicates production.\n" +
        "This script inserts development fixtures. Set ALLOW_JOB_SEED=true to override explicitly.",
    );
    process.exit(1);
  }
}

async function readDevVars(): Promise<Record<string, string>> {
  try {
    const raw = await readFile(join(dirname(fileURLToPath(import.meta.url)), "../.dev.vars"), "utf8");
    const vars: Record<string, string> = {};
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
      if (m?.[1] && !line.trimStart().startsWith("#")) vars[m[1]] = m[2] ?? "";
    }
    return vars;
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const daysAgo = (n: number, hourOffset = 0): Date =>
  new Date(Date.now() - n * 24 * 60 * 60 * 1000 + hourOffset * 60 * 60 * 1000);

interface CompanySeed {
  slug: string;
  name: string;
  website: string;
  description: string;
  logoUrl: string;
  location: string;
  isVerified: boolean;
}

const companies: CompanySeed[] = [
  { slug: "northbeam-labs", name: "Northbeam Labs", website: "https://northbeam-labs.example.com", description: "Developer tools for event analytics. Small team, deep technical work, remote-first across EU time zones.", logoUrl: "", location: "Berlin, Germany", isVerified: true },
  { slug: "helio-payments", name: "Helio Payments", website: "https://heliopay.example.com", description: "Payment infrastructure for marketplaces. Series A, 28 people, hybrid working from Lisbon.", logoUrl: "", location: "Lisbon, Portugal", isVerified: true },
  { slug: "quanta-health", name: "Quanta Health", website: "https://quantahealth.example.com", description: "Clinical data platform used by 40+ hospitals. HIPAA-compliant pipelines, on-site hybrid in Boston.", logoUrl: "", location: "Boston, MA", isVerified: true },
  { slug: "fernwood-studio", name: "Fernwood Studio", website: "https://fernwood.example.com", description: "Product design studio shipping brand systems and interfaces for climate-tech startups.", logoUrl: "", location: "Remote (EU)", isVerified: false },
  { slug: "orbitfret", name: "Orbitfret Logistics", website: "https://orbitfret.example.com", description: "Freight routing and customs automation for European carriers. Office-first in Rotterdam.", logoUrl: "", location: "Rotterdam, Netherlands", isVerified: false },
  { slug: "plumline-ai", name: "Plumline AI", website: "https://plumlineai.example.com", description: "Applied LLM tooling for legal research teams. Fully remote, async, documentation-first culture.", logoUrl: "", location: "Remote (Global)", isVerified: false },
];

interface JobSeed {
  slug: string;
  companySlug: string;
  title: string;
  category: string;
  techStack: string[];
  jobType: "full_time" | "internship" | "contract";
  workMode: "remote" | "hybrid" | "onsite";
  location: string;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  salaryPeriod: SalaryPeriod | null;
  description: string;
  requirements: string;
  isFeatured?: boolean;
  status?: "open" | "paused" | "closed";
  moderationStatus?: "approved" | "pending" | "flagged";
  flagReason?: string;
  daysOld: number;
}

const requirementsText = (items: string[]) => items.map((r) => `- ${r}`).join("\n");

const jobs: JobSeed[] = [
  // --- Northbeam Labs (verified) ---
  { slug: "senior-frontend-engineer-northbeam", companySlug: "northbeam-labs", title: "Senior Frontend Engineer", category: "Frontend", techStack: ["React", "TypeScript", "Vite", "Tailwind CSS"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: 70000, salaryMax: 95000, currency: "EUR", salaryPeriod: "year", description: "Own the client architecture of our analytics workspace: charts, virtualized tables, and a design system used by thousands of analysts daily.\n\nYou will work in a small frontend guild, reviewing each other's work and setting standards for performance and accessibility.", requirements: requirementsText(["5+ years building production React applications", "Strong TypeScript and data-visualization experience", "Care about accessibility and Core Web Vitals"]), isFeatured: true, daysOld: 2 },
  { slug: "staff-backend-engineer-go-northbeam", companySlug: "northbeam-labs", title: "Staff Backend Engineer (Go)", category: "Backend", techStack: ["Go", "PostgreSQL", "Kafka", "Redis"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: 85000, salaryMax: 110000, currency: "EUR", salaryPeriod: "year", description: "Design ingestion pipelines that process 2B+ events per day. You will own latency budgets and lead the migration of our legacy consumer fleet.", requirements: requirementsText(["Deep Go experience in high-throughput systems", "Kafka or similar streaming platforms", "Comfortable with on-call for your own services"]), isFeatured: true, daysOld: 4 },
  { slug: "devops-engineer-northbeam", companySlug: "northbeam-labs", title: "DevOps Engineer", category: "DevOps", techStack: ["Kubernetes", "Terraform", "AWS", "Grafana"], jobType: "full_time", workMode: "hybrid", location: "Berlin, Germany", salaryMin: 65000, salaryMax: 85000, currency: "EUR", salaryPeriod: "year", description: "Keep our multi-region Kubernetes fleet boring. Automate everything, alert on what matters, and delete the rest.", requirements: requirementsText(["Production Kubernetes experience", "Terraform in a team setting", "SRE mindset: SLOs before dashboards"]), daysOld: 7 },
  { slug: "ux-researcher-contract-northbeam", companySlug: "northbeam-labs", title: "UX Researcher (6-month contract)", category: "Design", techStack: ["Figma", "Dovetail"], jobType: "contract", workMode: "remote", location: "Remote (Global)", salaryMin: 45, salaryMax: 55, currency: "EUR", salaryPeriod: "hour", description: "Run a discovery sprint for our next workspace release: interviews, usability tests, and a findings report the whole company will actually read.", requirements: requirementsText(["Portfolio of research projects with measurable outcomes", "Experience with B2B products"]), daysOld: 9 },
  { slug: "frontend-intern-northbeam", companySlug: "northbeam-labs", title: "Frontend Engineering Intern", category: "Frontend", techStack: ["React", "JavaScript", "CSS"], jobType: "internship", workMode: "hybrid", location: "Berlin, Germany", salaryMin: 1200, salaryMax: null, currency: "EUR", salaryPeriod: "month", description: "A 6-month internship where you ship real features to production from week two, paired with a senior mentor.", requirements: requirementsText(["Basic React and Git knowledge", "Enrolled student or recent graduate"]), daysOld: 12 },

  // --- Helio Payments (verified) ---
  { slug: "senior-product-engineer-helio", companySlug: "helio-payments", title: "Senior Product Engineer", category: "Full-stack", techStack: ["TypeScript", "React", "Node.js", "MongoDB"], jobType: "full_time", workMode: "hybrid", location: "Lisbon, Portugal", salaryMin: 60000, salaryMax: 80000, currency: "EUR", salaryPeriod: "year", description: "Ship marketplace payment flows end to end: checkout UI, idempotent payment APIs, and the reconciliation jobs behind them.", requirements: requirementsText(["4+ years full-stack TypeScript", "Understanding of idempotency and exactly-once effects", "Payment or fintech experience is a plus"]), isFeatured: true, daysOld: 1 },
  { slug: "backend-engineer-payments-helio", companySlug: "helio-payments", title: "Backend Engineer (Payments Core)", category: "Backend", techStack: ["Node.js", "MongoDB", "RabbitMQ", "Docker"], jobType: "full_time", workMode: "hybrid", location: "Lisbon, Portugal", salaryMin: 55000, salaryMax: 72000, currency: "EUR", salaryPeriod: "year", description: "Build the ledger that every marketplace transaction flows through. Strong consistency, careful migrations, and clean audit trails.", requirements: requirementsText(["Solid Node.js and MongoDB experience", "ACID transactions and data modeling", "Written and spoken English"]), daysOld: 3 },
  { slug: "qa-automation-engineer-helio", companySlug: "helio-payments", title: "QA Automation Engineer", category: "QA", techStack: ["Playwright", "TypeScript", "GitHub Actions"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "Own the end-to-end suite that guards every release. You set the bar for what \"ready to ship\" means.", requirements: requirementsText(["Playwright or Cypress experience", "CI pipeline ownership"]), daysOld: 6 },
  { slug: "compliance-analyst-helio", companySlug: "helio-payments", title: "Compliance Analyst", category: "Product", techStack: ["SQL", "Metabase"], jobType: "full_time", workMode: "onsite", location: "Lisbon, Portugal", salaryMin: 38000, salaryMax: 48000, currency: "EUR", salaryPeriod: "year", description: "Work between engineering and regulators: PCI audits, KYC flows, and documentation that keeps our licenses healthy.", requirements: requirementsText(["Fintech compliance background", "SQL basics for data checks"]), daysOld: 14 },

  // --- Quanta Health (verified) ---
  { slug: "data-engineer-quanta", companySlug: "quanta-health", title: "Data Engineer (Clinical Pipelines)", category: "Data", techStack: ["Python", "Airflow", "Snowflake", "dbt"], jobType: "full_time", workMode: "hybrid", location: "Boston, MA", salaryMin: 130000, salaryMax: 165000, currency: "USD", salaryPeriod: "year", description: "Build HIPAA-compliant ELT pipelines feeding hospital dashboards. Correctness beats cleverness; patients depend on these numbers.", requirements: requirementsText(["3+ years Python data engineering", "Airflow orchestration in production", "Healthcare data experience is a plus"]), daysOld: 5 },
  { slug: "mobile-engineer-react-native-quanta", companySlug: "quanta-health", title: "Mobile Engineer (React Native)", category: "Mobile", techStack: ["React Native", "TypeScript", "Fastlane"], jobType: "full_time", workMode: "onsite", location: "Boston, MA", salaryMin: 120000, salaryMax: 150000, currency: "USD", salaryPeriod: "year", description: "Our clinician-facing app is used on every ward round. Build offline-first sync and a UI that works with gloves on.", requirements: requirementsText(["2+ years React Native in production", "Offline-first data synchronization"]), daysOld: 8 },
  { slug: "machine-learning-engineer-quanta", companySlug: "quanta-health", title: "Machine Learning Engineer", category: "Data", techStack: ["Python", "PyTorch", "MLflow"], jobType: "full_time", workMode: "hybrid", location: "Boston, MA", salaryMin: 150000, salaryMax: 190000, currency: "USD", salaryPeriod: "year", description: "Take triage-prediction models from notebook to bedside: evaluation, monitoring, and honest clinical validation.", requirements: requirementsText(["Deployed ML models with monitoring", "PyTorch, scikit-learn", "Communicate uncertainty clearly"]), isFeatured: true, daysOld: 3 },
  { slug: "backend-intern-quanta", companySlug: "quanta-health", title: "Backend Engineering Intern", category: "Backend", techStack: ["Python", "FastAPI", "PostgreSQL"], jobType: "internship", workMode: "hybrid", location: "Boston, MA", salaryMin: 28, salaryMax: null, currency: "USD", salaryPeriod: "hour", description: "Summer internship on our data access layer. You will write tests that outlive your internship.", requirements: requirementsText(["Python fundamentals", "Interest in healthcare technology"]), daysOld: 16 },

  // --- Fernwood Studio ---
  { slug: "product-designer-fernwood", companySlug: "fernwood-studio", title: "Product Designer", category: "Design", techStack: ["Figma", "Framer"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: 55000, salaryMax: 70000, currency: "EUR", salaryPeriod: "year", description: "Design interfaces for climate-tech clients from discovery to polished handoff. Small studio, high craft, no pixel pushed without a reason.", requirements: requirementsText(["Portfolio with shipped product work", "Systems thinking over one-off screens"]), daysOld: 2 },
  { slug: "brand-designer-contract-fernwood", companySlug: "fernwood-studio", title: "Brand Designer (Contract)", category: "Design", techStack: ["Illustrator", "After Effects"], jobType: "contract", workMode: "remote", location: "Remote (Global)", salaryMin: 40, salaryMax: 50, currency: "EUR", salaryPeriod: "hour", description: "Three-month engagement building a brand system for a renewable-energy marketplace: logo, motion, and guidelines.", requirements: requirementsText(["Strong identity and motion portfolio", "Comfortable presenting to founders"]), daysOld: 10 },
  { slug: "design-intern-fernwood", companySlug: "fernwood-studio", title: "Design Intern", category: "Design", techStack: ["Figma"], jobType: "internship", workMode: "remote", location: "Remote (EU)", salaryMin: 900, salaryMax: null, currency: "EUR", salaryPeriod: "month", description: "Paid remote internship: you will support two client projects and own the studio's component library cleanup.", requirements: requirementsText(["Figma proficiency", "A portfolio of student or personal projects"]), daysOld: 20 },
  { slug: "webflow-developer-fernwood", companySlug: "fernwood-studio", title: "Webflow Developer", category: "Frontend", techStack: ["Webflow", "HTML", "CSS"], jobType: "contract", workMode: "remote", location: "Remote (EU)", salaryMin: 35, salaryMax: 45, currency: "EUR", salaryPeriod: "hour", description: "Turn our Figma files into fast marketing sites that score 95+ on Lighthouse.", requirements: requirementsText(["Webflow portfolio", "Responsive, accessible builds"]), daysOld: 18 },

  // --- Orbitfret Logistics ---
  { slug: "senior-java-engineer-orbitfret", companySlug: "orbitfret", title: "Senior Java Engineer (Routing)", category: "Backend", techStack: ["Java", "Spring Boot", "PostGIS", "RabbitMQ"], jobType: "full_time", workMode: "onsite", location: "Rotterdam, Netherlands", salaryMin: 70000, salaryMax: 90000, currency: "EUR", salaryPeriod: "year", description: "Own the routing engine that plans 12,000 truck movements a day. Map data, constraints, and a lot of real-world messiness.", requirements: requirementsText(["Strong Java and Spring Boot", "Geospatial data experience (PostGIS)"]), daysOld: 4 },
  { slug: "devops-sre-orbitfret", companySlug: "orbitfret", title: "DevOps / SRE", category: "DevOps", techStack: ["Ansible", "Prometheus", "Azure", "Bash"], jobType: "full_time", workMode: "hybrid", location: "Rotterdam, Netherlands", salaryMin: 60000, salaryMax: 78000, currency: "EUR", salaryPeriod: "year", description: "Industrial-grade reliability for a 24/7 logistics platform. You will like on-call here because incidents are rare and well-run.", requirements: requirementsText(["Azure or AWS infrastructure", "Prometheus and alert design"]), daysOld: 11 },
  { slug: "data-analyst-orbitfret", companySlug: "orbitfret", title: "Data Analyst", category: "Data", techStack: ["SQL", "Power BI", "Python"], jobType: "full_time", workMode: "onsite", location: "Rotterdam, Netherlands", salaryMin: 45000, salaryMax: 58000, currency: "EUR", salaryPeriod: "year", description: "Turn GPS and customs data into decisions: fleet utilization, lane profitability, and delay prediction backtests.", requirements: requirementsText(["Advanced SQL", "Stakeholder-friendly communication"]), daysOld: 13 },
  { slug: "account-manager-orbitfret", companySlug: "orbitfret", title: "Account Manager (Carriers)", category: "Marketing", techStack: ["HubSpot", "Salesforce"], jobType: "full_time", workMode: "onsite", location: "Rotterdam, Netherlands", salaryMin: 42000, salaryMax: 55000, currency: "EUR", salaryPeriod: "year", description: "Own relationships with 40 carrier partners: onboarding, rate negotiations, and keeping our marketplace liquid.", requirements: requirementsText(["B2B account management", "Logistics domain knowledge"]), daysOld: 15 },
  { slug: "mobile-engineer-flutter-orbitfret", companySlug: "orbitfret", title: "Mobile Engineer (Flutter)", category: "Mobile", techStack: ["Flutter", "Dart", "Firebase"], jobType: "full_time", workMode: "hybrid", location: "Rotterdam, Netherlands", salaryMin: 55000, salaryMax: 70000, currency: "EUR", salaryPeriod: "year", description: "Our driver app runs offline for hours at a time. Make background sync and navigation rock-solid.", requirements: requirementsText(["2+ years Flutter in production", "Background execution on iOS and Android"]), status: "paused", daysOld: 9 },

  // --- Plumline AI ---
  { slug: "fullstack-engineer-plumline", companySlug: "plumline-ai", title: "Full-stack Engineer (LLM Tooling)", category: "Full-stack", techStack: ["TypeScript", "React", "Hono", "MongoDB", "OpenAI API"], jobType: "full_time", workMode: "remote", location: "Remote (Global)", salaryMin: 110000, salaryMax: 150000, currency: "USD", salaryPeriod: "year", description: "Build the workspace where legal researchers shape and evaluate LLM-assisted research pipelines. Product thinking plus real distributed systems.", requirements: requirementsText(["Strong TypeScript across the stack", "Experience integrating LLM APIs", "Async remote working habits"]), isFeatured: true, daysOld: 1 },
  { slug: "prompt-engineer-plumline", companySlug: "plumline-ai", title: "Applied AI Engineer", category: "Data", techStack: ["Python", "LangChain", "PostgreSQL", "pgvector"], jobType: "full_time", workMode: "remote", location: "Remote (Global)", salaryMin: 100000, salaryMax: 140000, currency: "USD", salaryPeriod: "year", description: "Own retrieval quality end to end: chunking, embeddings, evaluation harnesses, and the metrics that prove improvements.", requirements: requirementsText(["RAG systems in production", "Statistical evaluation of model quality"]), daysOld: 5 },
  { slug: "technical-writer-contract-plumline", companySlug: "plumline-ai", title: "Technical Writer (Contract)", category: "Marketing", techStack: ["Markdown", "Notion"], jobType: "contract", workMode: "remote", location: "Remote (Global)", salaryMin: 50, salaryMax: 65, currency: "USD", salaryPeriod: "hour", description: "Rewrite our API docs so they answer questions instead of raising them. You will interview engineers and delete a lot of prose.", requirements: requirementsText(["Developer-facing writing samples", "Comfortable reading TypeScript"]), daysOld: 8 },
  { slug: "frontend-engineer-plumline", companySlug: "plumline-ai", title: "Frontend Engineer (Design Systems)", category: "Frontend", techStack: ["React", "TypeScript", "Radix UI", "Storybook"], jobType: "full_time", workMode: "remote", location: "Remote (Global)", salaryMin: 90000, salaryMax: 125000, currency: "USD", salaryPeriod: "year", description: "Own the component library and documentation site used by every product team. Accessibility is a feature, not a backlog.", requirements: requirementsText(["Deep React and design-system experience", "WCAG 2.2 fluency"]), daysOld: 6 },
  { slug: "growth-marketer-plumline", companySlug: "plumline-ai", title: "Growth Marketer", category: "Marketing", techStack: ["Google Analytics", "Ahrefs"], jobType: "full_time", workMode: "remote", location: "Remote (Global)", salaryMin: 70000, salaryMax: 95000, currency: "USD", salaryPeriod: "year", description: "Own the funnel from developer blog post to activated team. Experiment weekly; report what actually moved.", requirements: requirementsText(["B2B SaaS growth experience", "Comfortable with light SQL"]), status: "closed", daysOld: 22 },

  // --- Special states: paused / closed / pending / flagged (never in public list) ---
  { slug: "senior-rust-engineer-northbeam-paused", companySlug: "northbeam-labs", title: "Senior Rust Engineer (Performance)", category: "Backend", techStack: ["Rust", "Tokio", "Kafka"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: 80000, salaryMax: 105000, currency: "EUR", salaryPeriod: "year", description: "Rewrite our hottest ingestion path in Rust. This role is paused while we re-budget; it must not appear in public listings.", requirements: requirementsText(["Production Rust experience"]), status: "paused", daysOld: 7 },
  { slug: "platform-engineer-helio-closed", companySlug: "helio-payments", title: "Platform Engineer", category: "DevOps", techStack: ["AWS", "Terraform", "Kubernetes"], jobType: "full_time", workMode: "hybrid", location: "Lisbon, Portugal", salaryMin: 62000, salaryMax: 80000, currency: "EUR", salaryPeriod: "year", description: "Filled internally - closed to applicants. Detail page must show the 'no longer accepting applications' state.", requirements: requirementsText(["Platform engineering experience"]), status: "closed", daysOld: 25 },
  { slug: "junior-data-engineer-quanta-pending", companySlug: "quanta-health", title: "Junior Data Engineer", category: "Data", techStack: ["Python", "SQL", "Airflow"], jobType: "full_time", workMode: "hybrid", location: "Boston, MA", salaryMin: 85000, salaryMax: 100000, currency: "USD", salaryPeriod: "year", description: "Awaiting moderation review - must be invisible in public listings and 404 on detail.", requirements: requirementsText(["0-2 years experience"]), moderationStatus: "pending", daysOld: 2 },
  { slug: "content-marketer-fernwood-pending", companySlug: "fernwood-studio", title: "Content Marketer", category: "Marketing", techStack: ["WordPress", "Google Analytics"], jobType: "contract", workMode: "remote", location: "Remote (EU)", salaryMin: 30, salaryMax: 40, currency: "EUR", salaryPeriod: "hour", description: "Awaiting moderation - must never appear publicly.", requirements: requirementsText(["Content portfolio"]), moderationStatus: "pending", daysOld: 3 },
  { slug: "crypto-analyst-plumline-flagged", companySlug: "plumline-ai", title: "Crypto Market Analyst", category: "Data", techStack: ["Python", "Trading APIs"], jobType: "contract", workMode: "remote", location: "Remote (Global)", salaryMin: 60, salaryMax: 90, currency: "USD", salaryPeriod: "hour", description: "Flagged by moderation for violating posting guidelines - must never appear publicly.", requirements: requirementsText(["N/A"]), moderationStatus: "flagged", flagReason: "Posting guidelines violation: investment-advice role category not permitted.", daysOld: 4 },
  { slug: "junior-qa-orbitfret-flagged", companySlug: "orbitfret", title: "Junior QA Tester (Unpaid Trial)", category: "QA", techStack: ["Selenium"], jobType: "internship", workMode: "onsite", location: "Rotterdam, Netherlands", salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "Flagged for unpaid-trial terms - must never appear publicly.", requirements: requirementsText(["N/A"]), moderationStatus: "flagged", flagReason: "Unpaid trial work period violates posting guidelines.", daysOld: 6 },
  { slug: "head-of-product-helio-open", companySlug: "helio-payments", title: "Head of Product", category: "Product", techStack: ["Linear", "Amplitude"], jobType: "full_time", workMode: "hybrid", location: "Lisbon, Portugal", salaryMin: 90000, salaryMax: 110000, currency: "EUR", salaryPeriod: "year", description: "First product leadership hire: own the roadmap for our payments platform and grow the product team to six.", requirements: requirementsText(["8+ years product experience", "Led a product team of 3+"]), daysOld: 11 },
  { slug: "senior-qa-engineer-quanta-open", companySlug: "quanta-health", title: "Senior QA Engineer", category: "QA", techStack: ["Cypress", "TypeScript", "TestRail"], jobType: "full_time", workMode: "remote", location: "Remote (US)", salaryMin: 105000, salaryMax: 130000, currency: "USD", salaryPeriod: "year", description: "Lead quality for clinical dashboards where a wrong number is a patient-safety issue. Design the test pyramid, then defend it.", requirements: requirementsText(["7+ years QA engineering", " Cypress in production", "Healthcare or regulated domain"]), daysOld: 7 },
  { slug: "frontend-engineer-fernwood-open", companySlug: "fernwood-studio", title: "Frontend Engineer (Studio Projects)", category: "Frontend", techStack: ["React", "TypeScript", "Next.js", "Tailwind CSS"], jobType: "full_time", workMode: "remote", location: "Remote (EU)", salaryMin: 58000, salaryMax: 72000, currency: "EUR", salaryPeriod: "year", description: "Bridge design and engineering: implement client products with the same care the studio puts into its Figma files.", requirements: requirementsText(["3+ years React", "Eye for typography and motion details"]), daysOld: 5 },
  { slug: "solutions-engineer-plumline-open", companySlug: "plumline-ai", title: "Solutions Engineer", category: "Product", techStack: ["TypeScript", "Python", "REST APIs"], jobType: "full_time", workMode: "remote", location: "Remote (Global)", salaryMin: null, salaryMax: null, currency: null, salaryPeriod: null, description: "Be the technical bridge to enterprise legal customers: demos, integrations, and feedback loops that shape the roadmap.", requirements: requirementsText(["3+ years solutions or support engineering", "Working knowledge of LLM applications"]), daysOld: 14 },
  { slug: "site-reliability-intern-orbitfret-open", companySlug: "orbitfret", title: "Site Reliability Intern", category: "DevOps", techStack: ["Linux", "Docker", "Python"], jobType: "internship", workMode: "hybrid", location: "Rotterdam, Netherlands", salaryMin: 700, salaryMax: null, currency: "EUR", salaryPeriod: "month", description: "Six-month internship shadowing the SRE team: observability rollout, runbooks, and your first incident review.", requirements: requirementsText(["Linux fundamentals", "Curiosity about failure modes"]), daysOld: 17 },
];

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

async function seed(db: Db): Promise<void> {
  const now = new Date();
  const ownerClerkId = "user_seed_owner_placeholder";

  // Placeholder owner user document (no fake Clerk account).
  // Plus a dev candidate used with VITE_MOCK_CLERK=1 browser verification.
  const now0 = new Date();
  await db.collection("users").updateOne(
    { clerkId: "user_seed_admin" },
    {
      $set: {
        email: "seed-admin@hirepulse.local",
        fullName: "Dev Admin",
        role: "admin",
        isActive: true,
        headline: "Platform team",
        skills: [],
        experienceSummary: "",
        portfolioUrl: "",
        resumeUrl: "",
        avatarUrl: "",
        updatedAt: now0,
      },
      $setOnInsert: { createdAt: now0 },
    },
    { upsert: true },
  );
  await db.collection("users").updateOne(
    { clerkId: "user_seed_candidate" },
    {
      $set: {
        email: "seed-candidate@hirepulse.local",
        fullName: "Dev Candidate",
        role: "candidate",
        isActive: true,
        headline: "Frontend engineer who loves design systems",
        skills: ["React", "TypeScript"],
        experienceSummary: "Six years building product UIs.",
        portfolioUrl: "https://example.com/dev-candidate",
        resumeUrl: "",
        resumeAsset: {
          publicId: "hirepulse/resumes/dev-seed-candidate/dev-resume-asset",
          resourceType: "raw", deliveryType: "authenticated", format: "pdf",
          bytes: 123456, originalFilename: "dev-resume.pdf", folder: "hirepulse/resumes/dev-seed-candidate",
        },
        avatarUrl: "",
        updatedAt: now0,
      },
      $setOnInsert: { createdAt: now0 },
    },
    { upsert: true },
  );
  await db.collection("users").updateOne(
    { clerkId: ownerClerkId },
    {
      $set: {
        email: "seed-owner@hirepulse.local",
        fullName: "Seed Owner",
        role: "employer",
        isActive: true,
        updatedAt: now,
      },
      $setOnInsert: {
        headline: "",
        skills: [],
        experienceSummary: "",
        portfolioUrl: "",
        resumeUrl: "",
        avatarUrl: "",
        createdAt: now,
      },
    },
    { upsert: true },
  );

  // Companies: upsert by slug, remember _id for job documents.
  const companyIdBySlug = new Map<string, string>();
  for (const c of companies) {
    const doc: Omit<CompanyDoc, "_id"> = {
      ownerId: ownerClerkId,
      name: c.name,
      slug: c.slug,
      website: c.website,
      description: c.description,
      logoUrl: c.logoUrl,
      location: c.location,
      isVerified: c.isVerified,
      isSuspended: false,
      suspendReason: null,
      suspendedAt: null,
      suspendedBy: null,
      verifiedBy: null,
      verifiedAt: c.isVerified ? daysAgo(50) : null,
      createdAt: daysAgo(60),
      updatedAt: now,
    };
    const result = await db
      .collection<CompanyDoc>("companies")
      .findOneAndUpdate({ slug: c.slug }, { $set: doc }, { upsert: true, returnDocument: "after" });
    companyIdBySlug.set(c.slug, String(result?._id));
  }

  let insertedOrUpdated = 0;
  for (const j of jobs) {
    const companyId = companyIdBySlug.get(j.companySlug);
    if (!companyId) throw new Error(`Company ${j.companySlug} missing from map`);
    const doc: Omit<JobDoc, "_id"> = {
      companyId,
      postedBy: ownerClerkId,
      title: j.title,
      slug: j.slug,
      category: j.category,
      techStack: j.techStack,
      jobType: j.jobType,
      workMode: j.workMode,
      location: j.location,
      salaryMin: j.salaryMin,
      salaryMax: j.salaryMax,
      currency: j.currency,
      salaryPeriod: j.salaryPeriod,
      description: j.description,
      requirements: j.requirements,
      status: j.status ?? "open",
      moderationStatus: j.moderationStatus ?? "approved",
      isFeatured: j.isFeatured ?? false,
      flagReason: j.flagReason ?? null,
      moderatedBy: j.moderationStatus === "approved" ? "user_seed_admin" : null,
      moderatedAt: j.moderationStatus === "approved" ? daysAgo(Math.max(1, j.daysOld - 1)) : null,
      companySuspended: false,
      createdAt: daysAgo(j.daysOld),
      updatedAt: now,
    };
    const result = await db.collection<JobDoc>("jobs").updateOne(
      { slug: j.slug },
      { $set: doc },
      { upsert: true },
    );
    insertedOrUpdated += result.upsertedCount + result.modifiedCount;
  }

  // ---------------------------------------------------------------------
  // Phase 4: employer demo company + applications across stages.
  // Idempotent: applications are upserted by the unique (jobId, candidateId)
  // pair; fake candidates have deterministic clerkIds.
  // ---------------------------------------------------------------------
  const employerClerkId = "user_seed_employer";
  await db.collection("users").updateOne(
    { clerkId: employerClerkId },
    {
      $set: {
        email: "seed-employer@hirepulse.local",
        fullName: "Dev Employer",
        role: "employer",
        isActive: true,
        headline: "Hiring manager",
        skills: [],
        experienceSummary: "",
        portfolioUrl: "",
        resumeUrl: "",
        avatarUrl: "",
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );

  const demoCompany = await db
    .collection<CompanyDoc>("companies")
    .findOneAndUpdate(
      { slug: "demo-co" },
      {
        $set: {
          ownerId: employerClerkId,
          name: "Demo Co",
          website: "https://demo.example.com",
          description: "Demo company used for local employer-portal verification.",
          location: "Remote (EU)",
          logoUrl: "",
          isVerified: true, // verified -> new jobs auto-approve
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
  const demoCompanyId = String(demoCompany?._id);

  const demoJobs: Array<{ slug: string; title: string; category: string; daysOld: number }> = [
    { slug: "demo-senior-react-engineer", title: "Senior React Engineer", category: "Frontend", daysOld: 3 },
    { slug: "demo-platform-engineer", title: "Platform Engineer", category: "DevOps", daysOld: 8 },
  ];
  const demoJobIds: string[] = [];
  for (const j of demoJobs) {
    const doc: Omit<JobDoc, "_id"> = {
      companyId: demoCompanyId,
      postedBy: employerClerkId,
      title: j.title,
      slug: j.slug,
      category: j.category,
      techStack: ["TypeScript"],
      jobType: "full_time",
      workMode: "remote",
      location: "Remote",
      salaryMin: 70000,
      salaryMax: 95000,
      currency: "EUR",
      salaryPeriod: "year",
      description:
        "Demo job description for local verification of the employer portal and applicant pipeline. ".repeat(2),
      requirements: "TypeScript experience.",
      status: "open",
      moderationStatus: "approved",
      isFeatured: false,
      flagReason: null,
      moderatedBy: "user_seed_admin",
      moderatedAt: daysAgo(Math.max(1, j.daysOld - 1)),
      companySuspended: false,
      createdAt: daysAgo(j.daysOld),
      updatedAt: now,
    };
    const result = await db
      .collection<JobDoc>("jobs")
      .findOneAndUpdate({ slug: j.slug }, { $set: doc }, { upsert: true, returnDocument: "after" });
    demoJobIds.push(String(result?._id));
  }

  const demoCandidates = [
    { clerkId: "user_seed_candidate", fullName: "Dev Candidate" },
    { clerkId: "user_seed_cand_2", fullName: "Ana Petrova" },
    { clerkId: "user_seed_cand_3", fullName: "Marco Silva" },
    { clerkId: "user_seed_cand_4", fullName: "Lena Fischer" },
    { clerkId: "user_seed_cand_5", fullName: "Tom Okafor" },
  ];
  for (const cand of demoCandidates.slice(1)) {
    await db.collection("users").updateOne(
      { clerkId: cand.clerkId },
      {
        $set: {
          email: `${cand.clerkId}@hirepulse.local`,
          fullName: cand.fullName,
          role: "candidate",
          isActive: true,
          headline: "Engineer",
          skills: ["TypeScript"],
          experienceSummary: "",
          portfolioUrl: "",
          resumeUrl: `https://example.com/${cand.clerkId}-resume.pdf`,
          avatarUrl: "",
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
  }

  // Applications: spread across stages on the first demo job.
  const plan: Array<{ cand: number; stage: "submitted" | "shortlisted" | "interview" | "hired" | "rejected"; job: number; daysOld: number }> = [
    { cand: 0, stage: "submitted", job: 0, daysOld: 1 },
    { cand: 1, stage: "shortlisted", job: 0, daysOld: 2 },
    { cand: 2, stage: "interview", job: 0, daysOld: 3 },
    { cand: 3, stage: "rejected", job: 0, daysOld: 4 },
    { cand: 4, stage: "hired", job: 0, daysOld: 5 },
    { cand: 1, stage: "submitted", job: 1, daysOld: 2 },
    { cand: 2, stage: "submitted", job: 1, daysOld: 3 },
  ];
  for (const item of plan) {
    const candidate = demoCandidates[item.cand]!;
    const userDoc = await db.collection("users").findOne({ clerkId: candidate.clerkId }, { projection: { _id: 1 } });
    if (!userDoc) continue;
    const jobId = demoJobIds[item.job]!;
    const createdAt = daysAgo(item.daysOld);
    const appResult = await db
      .collection<ApplicationDoc>("applications")
      .findOneAndUpdate(
        { jobId, candidateId: String(userDoc._id) },
        {
          $set: {
            stage: item.stage,
            coverNote:
              "I am excited about this role and have relevant experience with the described stack. Looking forward to hearing from you.",
            portfolioUrl: "",
            resumeUrl: `https://example.com/${candidate.clerkId}-resume.pdf`,
            updatedAt: now,
          },
          $setOnInsert: {
            jobId,
            candidateId: String(userDoc._id),
            companyId: demoCompanyId,
            jobTitle: demoJobs[item.job]!.title,
            companyName: "Demo Co",
            createdAt,
          },
        },
        { upsert: true, returnDocument: "after" },
      );
    const appId = String(appResult?._id);
    // Stage history: submitted event + one event per intermediate move.
    const path: Array<"submitted" | "shortlisted" | "interview" | "hired" | "rejected"> = ["submitted"];
    if (item.stage !== "submitted") {
      const flow: Array<"submitted" | "shortlisted" | "interview" | "hired" | "rejected"> = ["submitted", "shortlisted", "interview", "hired"];
      path.push(...flow.slice(1, flow.indexOf(item.stage) + 1));
    }
    let previous: string | null = null;
    for (let i = 0; i < path.length; i++) {
      const to = path[i]!;
      await db.collection("application_events").updateOne(
        { applicationId: appId, toStage: to },
        {
          $set: {
            fromStage: previous,
            note: i === 0 ? "Application submitted." : "Demo seed history.",
            changedBy: candidate.clerkId,
            createdAt: new Date(createdAt.getTime() + i * 60_000),
          },
          $setOnInsert: { applicationId: appId },
        },
        { upsert: true },
      );
      previous = to;
    }
  }

  // ---------------------------------------------------------------------
  // Phase 5: moderation material. Idempotent by slug/clerkId.
  //  - dev admin (user_seed_admin) already created above
  //  - an unverified company with a pending job
  //  - a flagged job on a verified company
  //  - a suspended company with an approved job
  // ---------------------------------------------------------------------
  const adminClerkId = "user_seed_admin";

  const unverifiedCompany = await db
    .collection<CompanyDoc>("companies")
    .findOneAndUpdate(
      { slug: "acme-unverified" },
      {
        $set: {
          ownerId: "user_seed_owner_placeholder",
          name: "Acme Unverified",
          website: "https://acme.example.com",
          description: "Unverified company used to exercise admin moderation flows locally.",
          logoUrl: "",
          location: "Remote",
          isVerified: false,
          isSuspended: false,
          suspendReason: null,
          suspendedAt: null,
          suspendedBy: null,
          verifiedBy: null,
          verifiedAt: null,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
  const unverifiedCompanyId = String(unverifiedCompany?._id);

  const suspendedCompany = await db
    .collection<CompanyDoc>("companies")
    .findOneAndUpdate(
      { slug: "shady-suspended" },
      {
        $set: {
          ownerId: "user_seed_owner_placeholder",
          name: "Shady Co (suspended)",
          website: "",
          description: "Suspended company used to exercise visibility rules locally.",
          logoUrl: "",
          location: "Nowhere",
          isVerified: false,
          isSuspended: true,
          suspendReason: "Posted misleading job ads (seed fixture)",
          suspendedAt: now,
          suspendedBy: adminClerkId,
          verifiedBy: null,
          verifiedAt: null,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
  const suspendedCompanyId = String(suspendedCompany?._id);

  const moderationJobs: Array<{
    slug: string;
    title: string;
    company: string;
    companyLabel: string;
    moderationStatus: "pending" | "approved" | "flagged";
    flagReason?: string;
    daysOld: number;
  }> = [
    { slug: "junior-frontend-acme", title: "Junior Frontend Developer", company: unverifiedCompanyId, companyLabel: "Acme Unverified", moderationStatus: "pending", daysOld: 2 },
    { slug: "data-analyst-acme", title: "Data Analyst (entry level)", company: unverifiedCompanyId, companyLabel: "Acme Unverified", moderationStatus: "pending", daysOld: 1 },
    { slug: "growth-marketer-acme", title: "Growth Marketer", company: unverifiedCompanyId, companyLabel: "Acme Unverified", moderationStatus: "pending", daysOld: 0 },
    { slug: "backend-engineer-flagged", title: "Backend Engineer (flagged example)", company: String(companyIdBySlug.get("northbeam-labs")), companyLabel: "Northbeam Labs", moderationStatus: "flagged", flagReason: "Salary range looks implausible for the seniority claimed", daysOld: 4 },
    { slug: "ml-engineer-suspended-co", title: "ML Engineer", company: suspendedCompanyId, companyLabel: "Shady Co (suspended)", moderationStatus: "approved", daysOld: 6 },
    { slug: "qa-lead-suspended-co", title: "QA Lead", company: suspendedCompanyId, companyLabel: "Shady Co (suspended)", moderationStatus: "approved", daysOld: 7 },
  ];
  for (const j of moderationJobs) {
    const doc: Omit<JobDoc, "_id"> = {
      companyId: j.company,
      postedBy: ownerClerkId,
      title: j.title,
      slug: j.slug,
      category: "Frontend",
      techStack: [],
      jobType: "full_time",
      workMode: "remote",
      location: "Remote",
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: null,
      description:
        "Seed fixture used for admin moderation and visibility-rule verification. This description is long enough to pass the public validation rules and contains no real offer. ".repeat(1),
      requirements: "",
      status: "open",
      moderationStatus: j.moderationStatus,
      isFeatured: false,
      flagReason: j.flagReason ?? null,
      moderatedBy: j.moderationStatus === "flagged" ? adminClerkId : null,
      moderatedAt: j.moderationStatus !== "pending" ? daysAgo(Math.max(0, j.daysOld - 1)) : null,
      companySuspended: j.company === suspendedCompanyId,
      createdAt: daysAgo(j.daysOld),
      updatedAt: now,
    };
    await db.collection<JobDoc>("jobs").updateOne({ slug: j.slug }, { $set: doc }, { upsert: true });
  }

  // Audit log sample entries (idempotent by action+target+summary).
  const auditEntries: Array<Omit<AuditLogDoc, "_id">> = [
    {
      adminId: adminClerkId,
      adminName: "Dev Admin",
      action: "company.suspend",
      targetType: "company",
      targetId: suspendedCompanyId,
      summary: "Suspended Shady Co (suspended): Posted misleading job ads (seed fixture)",
      before: { isSuspended: false },
      after: { isSuspended: true, affectedJobs: 2 },
      reason: "Posted misleading job ads (seed fixture)",
      createdAt: now,
    },
    {
      adminId: adminClerkId,
      adminName: "Dev Admin",
      action: "job.flag",
      targetType: "job",
      targetId: moderationJobs[3]!.slug,
      summary: "Flagged Backend Engineer (flagged example)",
      before: { moderationStatus: "approved" },
      after: { moderationStatus: "flagged" },
      reason: moderationJobs[3]!.flagReason ?? "",
      createdAt: daysAgo(1),
    },
  ];
  for (const entry of auditEntries) {
    await db.collection<AuditLogDoc>("admin_audit_logs").updateOne(
      { action: entry.action, targetId: entry.targetId, summary: entry.summary },
      { $set: entry },
      { upsert: true },
    );
  }

  console.log(
    `Seed complete: ${companies.length} companies, ${jobs.length} jobs (${insertedOrUpdated} upserts). ` +
      `Marker: ${SEED_MARKER}`,
  );
}

async function main(): Promise<void> {
  assertNotProduction();
  const devVars = await readDevVars();
  const uri = process.env.MONGODB_URI || devVars["MONGODB_URI"];
  if (!uri) {
    console.error("MONGODB_URI is not set (env or apps/api/.dev.vars).");
    process.exit(1);
  }
  const dbName = process.env.MONGO_DB_NAME || devVars["MONGO_DB_NAME"] || DB_NAME;
  // DEV-ONLY guard (Phase 7A-2): localhost URI AND a dev/test/e2e/scale db name.
  try {
    assertDevDatabase(uri, dbName);
  } catch (err) {
    if (err instanceof DbGuardError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8_000 });
  try {
    await client.connect();
    await seed(client.db(dbName));
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
