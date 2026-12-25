import { COMMAND } from './channel'
import skill from './skill.md?raw'

/** The guide to MyCal for an AI agent: what `mycal skill show` prints. */
export const AGENT_SKILL = skill.replaceAll(/\bmycal\b/gu, COMMAND)

/**
 * What "Copy a prompt for it" copies at the first step: one request in the person's voice, then the same
 * guide, so that the app and the command say the same.
 */
export const SETUP_PROMPT = `Help me set up MyCal on this Mac. Start with the provider question in this guide and wait for my answer:\n\n${AGENT_SKILL}`
