// lib/brandEngine/BrandPromptBuilder.ts

import type { PostPlan } from './types';
import type { Persona } from '../personas';

const CONTENT_LENSES = [
  {
    name: "Frontline Ground Truth",
    directive: "A vivid, authentic snapshot of the stakeholder's real day-to-day environment (drawn from their actual workflow, tools, desk clutter, bottlenecks, and workarounds). Put the reader in the scene with respect, sharp detail, and insider empathy."
  },
  {
    name: "The Tool Reality Check",
    directive: "A sharp, resonant critique of why bloated software or outdated processes fail practitioners in fast-paced environments. Contrast hype with the real cost in extra clicks, rework, and admin burden. Never ask the audience what to build or optimize."
  },
  {
    name: "Workflow Mechanics & Math",
    directive: "A granular breakdown of time, clicks, steps, or hidden overhead in the stakeholder's daily work. Show why simple, lightweight workflows beat bloated alternatives."
  },
  {
    name: "Practitioner Mirror",
    directive: "A relatable observation or provocative question where the reader immediately sees themselves or their peers. Ask about their lived experience or trade-offs—NEVER ask for product roadmap advice or engineering input."
  }
];

const LINKEDIN_STRUCTURES = [
  "Saveable Teardown / Checklist: Short 2-line setup before the 'See more' fold, followed by 3–5 concrete, bookmark-worthy takeaways grounded in real numbers or steps, then a grounded closing question about how peers handle it.",
  "Before → After Workflow Math: Open with the real time/click/cost tax of the old way, contrast it concisely with a simpler pattern, and end with the real trade-off.",
  "Counterintuitive Rule + Evidence: Lead with a blunt, specific rule in line 1, prove it with 2 short concrete observations from the field, and invite dissenting experiences in the comments.",
  "Frontline Field Note: A vivid 2–3 paragraph snapshot of what actually happens in the trenches, ending with one specific question practitioners genuinely want to answer."
];

class BrandPromptBuilder {
  build(plan: PostPlan, persona: Persona, externalContext: string = ''): string {
    const pConfig = (persona.config as Record<string, any>) || {};
    const formatRules = Array.isArray(pConfig.format_rules) 
      ? pConfig.format_rules.join(' | ') 
      : 'Write in first person. Short sentences. Plain English. No emojis or hashtags. Zero corporate fluff.';

    const selectedLinkedInStructure =
      LINKEDIN_STRUCTURES[Math.floor(Math.random() * LINKEDIN_STRUCTURES.length)];

    const platformConstraints = plan.platform === 'twitter' 
      ? `Twitter: 1 to 3 sentences maximum (strictly under 240 characters). Crisp, natural, direct. Write like a real practitioner texting a peer. Make the first line stop the scroll.`
      : `LinkedIn (400 to 1,200 characters):
- FOLD HOOK: Lines 1–2 (under ~180 characters total) must earn the "See more" click with concrete tension, a specific number, or a sharp frontline observation — zero throat-clearing.
- RECOMMENDED STRUCTURE: ${selectedLinkedInStructure}
- DWELL-TIME RHYTHM: 1 to 3 short sentences per paragraph with clean blank lines between paragraphs. NO walls of text, NO fake one-sentence-per-line broetry.
- COMMENT CLOSER: End with a grounded peer-experience question or crisp takeaway that rewards real practitioner stories — NEVER "Agree?", NEVER "Thoughts?", and NEVER ask for product roadmap/backlog advice.
- ZERO corporate platitudes, emojis, or hashtags.`;

    const sourceText = externalContext 
      ? `EXTERNAL CONTEXT (Use if relevant to the angle):\n${externalContext}`
      : 'No external sources provided. Use brand knowledge.';

    const performanceText = plan.performance_context
      ? `\nRECENT PERFORMANCE SIGNALS (Learn from what worked, do NOT copy verbatim):\n${plan.performance_context}\n`
      : '';

    // Select a strategic lens for variety
    const selectedLens = CONTENT_LENSES[Math.floor(Math.random() * CONTENT_LENSES.length)];

    return `BRAND: ${plan.brand_profile.brand_name}
${plan.brand_profile.primary_stakeholder_persona ? `PRIMARY STAKEHOLDER PERSONA: ${plan.brand_profile.primary_stakeholder_persona}` : `TARGET AUDIENCE: ${plan.target_audience}`}
${plan.brand_profile.ecosystem_dynamics ? `ECOSYSTEM DYNAMICS: ${plan.brand_profile.ecosystem_dynamics}` : ''}
${plan.brand_profile.operating_geography ? `OPERATING GEOGRAPHY: ${plan.brand_profile.operating_geography}` : ''}
VOICE & TONE: Grounded, authentic, conversational practitioner. Natural mix of field observations, builder reflections, and workflow teardowns.

CONTENT PILLAR: ${plan.pillar.name}
${plan.pillar.description ? `PILLAR CONTEXT: ${plan.pillar.description}` : ''}
ANGLE TO TAKE: ${plan.suggested_angle}
${plan.avoid_angles.length > 0 ? `AVOID THESE ANGLES (already covered recently):\n- ${plan.avoid_angles.join('\n- ')}` : ''}

STRATEGIC LENS FOR THIS SPECIFIC POST:
"${selectedLens.name}": ${selectedLens.directive}

BRAND KNOWLEDGE (Context only - do NOT pitch or sell this product directly):
${plan.brand_knowledge_context}
${performanceText}
${sourceText}

HOOK & SHAREABILITY PRINCIPLES:
- Write for strangers on the timeline, not insiders who already follow you.
- Make the reader/stakeholder the main character whenever possible.
- Ask internally: "Who would someone send or bookmark this for, and why?"
- Generate 5 distinct opening first-line options ("hook_options") for this exact idea, using varied frames:
  1. An uncomfortable or specific number
  2. A mirror question the reader immediately maps to themselves
  3. An unfair / sharp ranking or comparison
  4. A counterintuitive rule ("Don't..." / wrong instruction explained by line 2)
  5. A blunt, grounded frontline observation
- Pick the strongest hook for the main "content" field.

ABSOLUTE ANTI-AI-SLOP DIRECTIVES (STRICTLY ENFORCED):
1. ZERO SITCOM / COMEDY SKITS:
   - NO theatrical narrative setups ("Picture this:", "It was 9:04 PM...", "Here is what happened:").
   - NO scripted dialogue, fake scenarios, or exaggerated monologues.
   - NO cheesy forced punchlines, theatrical metaphors, or stand-up comedy scripts.
2. ZERO GURU PREACHINESS / BROETRY:
   - NO formulaic contrarian lecturing ("Nobody does X because of Y", "It's not about A. It's about B.", "The honest truth is...").
   - NO pseudo-profound LinkedIn poetry (do NOT break every single sentence onto its own line with fake epiphanies).
   - NO lecturing or talking down to professionals with sweeping absolutes.
3. SOUND LIKE A REAL HUMAN:
   - Write like a real practitioner typing a thoughtful post from their phone or laptop.
   - Grounded in tangible specifics: real objects on a desk, actual minutes, specific clicks, real observations.
4. ZERO SPRINT RETROSPECTIVES / BACKLOG QUESTIONS:
   - NEVER ask the audience how to build or optimize your product ("which should we optimize first: X or Y?"). You are not hosting a sprint retrospective.
   - NEVER talk like an AI engineer navel-gazing about models, pipelines, or prompts. Talk like an insider in this industry who cares about the stakeholder's real workflow.
   - NEVER write about customers or users as if they are lab mice in an experiment ("I watched a user do X..."). Frame observations with respect, empathy, and shared frustration.
   - Never use internal product terms: "our model", "sprint", "roadmap", "backlog".

NEVER SAY: ${plan.brand_profile.never_say.join(', ')}
NEVER DISCUSS: ${plan.brand_profile.never_topics.join(', ')}

PLATFORM CONSTRAINTS: ${platformConstraints}
FORMAT RULES: ${formatRules}

OUTPUT FORMAT (JSON):
{
  "content": "Your post content here",
  "hook_options": ["hook 1", "hook 2", "hook 3", "hook 4", "hook 5"],
  "theme_summary": "One-line summary of what this post is about",
  "narrative_tags": ["tag1", "tag2", "tag3"],
  "selected_url": "Source URL if you used one, else empty string"
}`;
  }
}

export const brandPromptBuilder = new BrandPromptBuilder();
