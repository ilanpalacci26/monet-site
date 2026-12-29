import {neon} from "@neondatabase/serverless";

export const members = new Set(["ilanh","ilanp","moshe"]);
export const boardOrigin = "https://genuine-sable-1d6c67.netlify.app";
export const reply = (data,status=200) => Response.json(data,{
  status,headers:{"Cache-Control":"no-store"}
});

export function database() {
  if (!process.env.MONET_DATABASE_URL) throw new Error("Database not configured");
  return neon(process.env.MONET_DATABASE_URL);
}
