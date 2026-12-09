import { redirect } from "next/navigation";
import TokuomaLobby from "./lobby";

export default async function TokuomaPage({ searchParams }: { searchParams: Promise<{ join?: string }> }) {
  const { join } = await searchParams;
  if (typeof join !== "string" || !/^[A-HJ-NP-Z2-9]{6}$/i.test(join)) redirect("/?mode=tokuoma");
  return <TokuomaLobby invite={join} />;
}
