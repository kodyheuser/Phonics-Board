# Use a supported Node.js LTS image (slim avoids Alpine musl native build issues with bcrypt)
FROM node:22-slim

# Set the working directory inside the container
WORKDIR /usr/src/app

# Copy package manifests first for better layer caching
COPY package*.json ./

# Install production dependencies deterministically
RUN npm ci --omit=dev

# Copy the application source code (respects .dockerignore)
COPY --chown=node:node . .

# Run as non-root user
USER node

# Expose port 8080 (Google Cloud Run expects this port)
ENV PORT=8080
ENV NODE_ENV=production
EXPOSE 8080

# Start the server
CMD ["npm", "start"]
