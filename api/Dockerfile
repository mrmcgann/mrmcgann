# The Tyrebiter API on Cloud Run, and the database's own jobs (the same image, run as the Cloud Run job "database" with
# migrate, move, compare or live: Data/DatabaseJobs.cs). Built with the .NET SDK, run on Microsoft's "chiseled" ASP.NET
# image: no shell, no package manager, a non-root user, only what the API needs (plus ICU and the time zone data:
# "-extra"). Built from the repository's root, as the image carries the database's migrations (supabase/migrations):
#   docker build -f api/Dockerfile -t tyrebiter-api .
# (api/Dockerfile.dockerignore sends Docker only the API's code and the migrations.)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src/api
COPY api/Directory.Build.props api/Tyrebiter.slnx ./
COPY api/src/Tyrebiter.Api/Tyrebiter.Api.csproj src/Tyrebiter.Api/
RUN dotnet restore src/Tyrebiter.Api/Tyrebiter.Api.csproj
COPY supabase/migrations/ /src/supabase/migrations/
COPY api/src/ src/
RUN dotnet publish src/Tyrebiter.Api/Tyrebiter.Api.csproj -c Release -o /app --no-restore -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled-extra
WORKDIR /app
COPY --from=build /app .
# Cloud Run sends traffic to 8080; the server's garbage collector suits a busy API; the commit it was built from names
# the release in Site health's error reports (CI passes it: --build-arg RELEASE=<commit>)
ARG RELEASE=local
ENV ASPNETCORE_HTTP_PORTS=8080 \
    DOTNET_gcServer=1 \
    Release=$RELEASE
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "Tyrebiter.Api.dll"]
