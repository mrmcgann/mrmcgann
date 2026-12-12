namespace Tyrebiter.Api.Tests;

/// <summary>One test database and one API for every test class (built once; the classes run one after another).</summary>
[CollectionDefinition("api")]
public sealed class ApiTestGroup : ICollectionFixture<ApiFactory>;
