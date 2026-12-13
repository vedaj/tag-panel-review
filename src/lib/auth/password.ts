import bcrypt from "bcryptjs";

// bcrypt, so that the password hashes copied from Supabase keep working
export const hashPassword = (password: string) => bcrypt.hash(password, 10);
export const verifyPassword = ({ password, hash }: { password: string; hash: string }) =>
	bcrypt.compare(password, hash);
