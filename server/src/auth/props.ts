import { z } from "zod";

export const PropsSchema = z.object({
  githubId: z.number().int().positive(),
  login: z.string().min(1),
});

export type Props = z.infer<typeof PropsSchema>;
