"""The five career roles, the standard project milestones and the setup guide (Phase 15, "Build Portfolio").

Each role is linked to ONE learning track (that link decides which certificate a finished capstone counts towards).
Nothing here is a statistic or a claim about the job market: "what employers look for" is general guidance in plain words.
"""

ROLES: list[dict] = [
    {
        "slug": "data-analyst", "title": "Data Analyst", "track_slug": "data-analysis",
        "employers_look_for": [
            "You can turn a messy spreadsheet or table into a clear answer to a business question.",
            "You use Excel or Google Sheets, SQL and a little Python or a dashboard tool, and you can show your work.",
            "You explain what the numbers mean to someone who is not technical, and you say what you would do next.",
        ],
    },
    {
        "slug": "ai-automation-specialist", "title": "AI Automation Specialist", "track_slug": "ai-automation-agents",
        "employers_look_for": [
            "You find a slow, repeated task in a small business and build a workflow that does it reliably.",
            "You connect tools together (forms, sheets, email, chat) with a no-code or low-code tool such as n8n, and add AI steps where they help.",
            "You think about what can go wrong (bad input, errors, costs) and build in checks, not just the happy path.",
        ],
    },
    {
        "slug": "ai-engineer", "title": "AI Engineer", "track_slug": "ai-engineering",
        "employers_look_for": [
            "You can build a working application on top of a large language model, not just chat with one.",
            "You get structured, checked answers from the model, and you test whether your app is actually good.",
            "You can deploy something people can open, and explain its limits honestly.",
        ],
    },
    {
        "slug": "ml-engineer", "title": "ML Engineer", "track_slug": "ml-engineering",
        "employers_look_for": [
            "You train a model with proper evaluation (a held-out test set, the right metric) and you can say when it is not good enough.",
            "You keep your work reproducible: clean code, a clear README, fixed random seeds, saved models.",
            "You can put a model behind an API and document it, including its limits and risks.",
        ],
    },
    {
        "slug": "digital-marketer-ai", "title": "Digital Marketer (AI)", "track_slug": "digital-marketing-ai",
        "employers_look_for": [
            "You can plan content and campaigns for a real small business, with a clear audience and a clear goal.",
            "You use AI tools to work faster, but you check facts, keep the brand's voice and never publish blindly.",
            "You measure results with simple KPIs and report them honestly, including what did not work.",
        ],
    },
]
ROLE_BY_SLUG = {r["slug"]: r for r in ROLES}
ROLE_BY_TRACK = {r["track_slug"]: r for r in ROLES}
LEVELS = ["beginner", "intermediate", "capstone"]
LEVEL_LABEL = {"beginner": "Beginner", "intermediate": "Intermediate", "capstone": "Capstone"}

# The same working order a real team follows. A learner ticks each one as they finish it.
MILESTONES: list[dict] = [
    {"key": "requirements", "title": "Requirements", "help": "Read the brief twice. Write down who the client is, what they need, and how you will know you are done (the acceptance criteria)."},
    {"key": "data", "title": "Data and setup", "help": "Create your GitHub repository and folders, install your tools, and get the data or resources the brief points to. Look at the data before you use it."},
    {"key": "build", "title": "Build", "help": "Build it in small steps and commit to Git after each working step, with a short clear message."},
    {"key": "test", "title": "Test", "help": "Check your work against the acceptance criteria. Try odd inputs. Fix what breaks."},
    {"key": "document", "title": "Document", "help": "Write a README a stranger can follow: what it is, how to run it, what you found or built, and its limits."},
    {"key": "deploy", "title": "Deploy / share", "help": "Put it somewhere a person can open it (a free host, or a public link to your dashboard or report)."},
    {"key": "present", "title": "Present", "help": "Explain it to the client in plain words: the problem, what you did, the result, and what you would do next."},
]
MILESTONE_KEYS = [m["key"] for m in MILESTONES]

SETUP_GUIDE_MD = """## Set up like a professional

**1. Create a GitHub repository**
- Sign in at github.com, press **New repository**. Use a short lowercase name such as `retail-sales-dashboard`.
- Tick **Add a README** and choose **Public** so employers can see it.

**2. Folder structure** (adjust to your project)
```
project-name/
  README.md        <- the first thing a reader sees
  data/            <- small sample data only (never passwords or private data)
  notebooks/ or src/   <- your analysis or code
  docs/            <- screenshots, report, slides
```

**3. README template**
```
# Project title
One sentence: what this is and who it is for (the practice client).
## The problem
## What I built / found
## How to run it
## Tools used
## Results and limits  (be honest about what it cannot do)
## What I would do next
```

**4. Tools to install** (all free): Git, a code editor such as VS Code, and the tools named in your brief.

**5. Where to deploy for free**: GitHub Pages (simple sites), Streamlit Community Cloud (Python dashboards), Hugging Face Spaces (small demos), Render (small web services). Free plans change, so read the host's own page before you start.

**6. Work like a team**: commit small and often, write messages like "Add monthly sales chart", never commit secrets, and keep notes of decisions in the README.
"""

PRESENT_GUIDES: dict[str, str] = {
    "github_profile": """## A clean GitHub profile
- Create a repository with your **exact username** and add a `README.md`: this README shows at the top of your profile.
- Put in it: your name, your target role, 3 to 5 skills, and links to your best projects. Keep it short.
- **Pin** your best 3 projects (Customize your pins). Each pinned project needs a good README and a short description.
- Use a clear photo or avatar and add your location (for example Ilorin, Nigeria).
- Do not show private data or secrets in any repository.""",
    "linkedin": """## LinkedIn headline and About
- **Headline:** your target role + what you do + your proof. Pattern: `Aspiring <role> | <skill 1>, <skill 2> | <one real project>`.
- **About:** four short paragraphs: who you are and what role you want; the skills you have really practised; one or two projects (what problem, what you built); how people can reach you.
- Use only things that are true. Do not claim jobs, clients or results you do not have. Practice projects are fine: say they are practice projects.""",
    "interview": """## Talking about a project in an interview
Use the **PRTR** shape, about two minutes:
1. **Problem:** who needed what (the practice client and the business problem).
2. **Role:** what you personally did and decided.
3. **Tools:** the tools you used and why you chose them.
4. **Result:** what it produced, and what you would improve. Say clearly it was a practice project.
Be ready for: "What was hardest?", "What would you do differently?", "How did you check it worked?" Answer with real examples from your own work.""",
}
