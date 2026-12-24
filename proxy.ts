import { withAuth } from 'next-auth/middleware';

const authProxy = withAuth({
  pages: {
    signIn: '/auth/signin',
  },
});

export const proxy = authProxy;
export default authProxy;

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|public|auth|privacy|terms|api/auth).*)',
  ],
};
