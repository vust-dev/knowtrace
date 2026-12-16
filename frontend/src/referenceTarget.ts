import { createContext } from "react";

export const ReferenceTarget = createContext<"_blank" | "_self">("_blank");
