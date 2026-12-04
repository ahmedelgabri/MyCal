import skill from './skill.md?raw'

/** The guide to MyCal for an AI agent: what `mycal skill show` prints. */
export const AGENT_SKILL = skill

/**
 * What "Copy a prompt for it" copies at the first step: one request in the person's voice, then the same
 * guide, so that the app and the command say the same.
 */
export const SETUP_PROMPT = `Help me set up MyCal on this Mac: a Google Cloud project for my Google calendars, and, if I use iCloud, an app-specific password. Guide me one step at a time, and wait for me after each step. This is MyCal's own guide:\n\n${skill}`
