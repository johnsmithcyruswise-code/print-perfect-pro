import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listGuestPrints = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: staff, error: roleError } = await context.supabase.rpc("is_staff", { _user_id: context.userId });
    if (roleError || !staff) throw new Error("Staff access only.");
    const { data, error } = await context.supabase
      .from("guest_print_orders")
      .select("*")
      .not("uploaded_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw new Error("Orders could not be loaded.");
    return data;
  });
