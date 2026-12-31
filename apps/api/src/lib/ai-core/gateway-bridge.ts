// Thin bridge to the RM model gateway so the AI Core never opens a second path to the provider.
// Kept as its own module so unit tests can swap it without touching the gateway's global breaker.
export { callModel } from '../ai/gateway';
