import { formAction, query } from "../../../src/index.js";

export const getUser = query(async (id: string) => ({ name: `User ${id}` }), "user");
export const saveUser = formAction(async (_data: FormData) => 1, "save");
export const emptyForm = () => new FormData();
