import { z } from "zod";
import { requireApiSession } from "@/lib/auth";
import { recordHumanReply } from "@/lib/threads";

const Input = z.object({ message: z.string().trim().min(1).max(5000) });
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const auth = requireApiSession(request, { mutation: true });
  if (auth.response) return auth.response;
  const parsed = Input.safeParse(await request.json());
  if (!parsed.success) return Response.json({ error: "The human reply is invalid." }, { status: 400 });
  const { id } = await context.params;
  try {
    const data = await recordHumanReply({ threadId: id, message: parsed.data.message, actorId: auth.session.sub });
    return Response.json({ data }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The human reply could not be recorded." }, { status: 409 });
  }
}
