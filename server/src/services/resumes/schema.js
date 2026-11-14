import { z } from 'zod';

const str = (max = 500) =>
  z
    .string()
    .transform((s) => s.slice(0, Math.max(max * 4, 4000)))
    .default('');
const list = (itemSchema, max = 30) =>
  z
    .array(itemSchema)
    .default([])
    .transform((arr) => arr.slice(0, max));
const bullets = list(z.string().transform((s) => s.slice(0, 4000)), 60);

export const resumeDataSchema = z.object({
  contact: z
    .object({
      name: str(160),
      headline: str(200),
      email: str(160),
      phone: str(80),
      location: str(200),
      links: list(z.object({ label: str(100), url: str(500) }), 20),
    })
    .prefault({}),
  summary: str(4000),
  experience: list(
    z.object({ id: str(60), title: str(200), company: str(200), location: str(200), start: str(60), end: str(60), bullets }),
    40,
  ),
  education: list(
    z.object({ id: str(60), school: str(250), degree: str(250), location: str(200), start: str(60), end: str(60), details: bullets }),
    25,
  ),
  projects: list(
    z.object({ id: str(60), name: str(200), link: str(500), tech: str(500), description: str(2500), bullets }),
    40,
  ),
  skills: list(z.object({ id: str(60), label: str(160), items: str(2000) }), 60),
  certifications: list(z.object({ id: str(60), name: str(250), issuer: str(250), date: str(80) }), 60),
  additional: list(z.object({ id: str(60), title: str(160), bullets }), 30),
});

export const TEMPLATE_IDS = ['classic', 'modern', 'compact'];
export const PAPER_IDS = ['letter', 'a4'];
