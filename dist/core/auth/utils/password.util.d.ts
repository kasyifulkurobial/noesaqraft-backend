export declare class PasswordUtil {
    private static readonly ITERATIONS;
    private static readonly KEY_LEN;
    private static readonly DIGEST;
    static hash(password: string): string;
    static verify(password: string, combinedHash: string): boolean;
}
