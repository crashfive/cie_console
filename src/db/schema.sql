/* ============================================================
   CIE Console — Phase 1 schema
   Target: SQL Server 2019 Express, database CIEConsole
   Run as:
     sqlcmd -S .\SQLEXPRESS -d CIEConsole -E -i src\db\schema.sql
   Re-runnable: every CREATE is guarded by an existence check.
   ============================================================ */

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

/* ---------- Assets (was PCS array) ---------- */
IF OBJECT_ID(N'dbo.Assets', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Assets (
        Id              NVARCHAR(64)  NOT NULL PRIMARY KEY,
        Hostname        NVARCHAR(128) NOT NULL,
        OS              NVARCHAR(128) NULL,
        IPAddress       NVARCHAR(45)  NULL,
        LastUser        NVARCHAR(128) NULL,
        Status          NVARCHAR(16)  NOT NULL,
        LastScan        DATETIME2     NULL,
        InvStatus       NVARCHAR(32)  NULL,
        Make            NVARCHAR(64)  NULL,
        Model           NVARCHAR(128) NULL,
        SerialNumber    NVARCHAR(64)  NULL,
        Processor       NVARCHAR(256) NULL,
        CPUCount        INT           NULL,
        CoreCount       INT           NULL,
        RAMGB           INT           NULL,
        OSVersion       NVARCHAR(64)  NULL,
        Lab             NVARCHAR(64)  NULL,
        LabLocation     NVARCHAR(64)  NULL,
        AssetTag        NVARCHAR(64)  NULL,
        TagColor        NVARCHAR(32)  NULL,
        SecurityID      NVARCHAR(64)  NULL,
        Supplier        NVARCHAR(128) NULL,
        SystemClass     NVARCHAR(64)  NULL,
        Tier            NVARCHAR(16)  NULL,
        CreatedAt       DATETIME2     NOT NULL CONSTRAINT DF_Assets_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt       DATETIME2     NOT NULL CONSTRAINT DF_Assets_UpdatedAt DEFAULT SYSUTCDATETIME()
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assets_Status' AND object_id = OBJECT_ID(N'dbo.Assets'))
    CREATE INDEX IX_Assets_Status ON dbo.Assets(Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assets_OS' AND object_id = OBJECT_ID(N'dbo.Assets'))
    CREATE INDEX IX_Assets_OS ON dbo.Assets(OS);
GO

/* ---------- InstalledApps (was pc.apps arrays) ---------- */
IF OBJECT_ID(N'dbo.InstalledApps', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.InstalledApps (
        Id           BIGINT        IDENTITY(1,1) PRIMARY KEY,
        AssetId      NVARCHAR(64)  NOT NULL,
        Name         NVARCHAR(256) NOT NULL,
        Version      NVARCHAR(64)  NULL,
        Publisher    NVARCHAR(128) NULL,
        InstallDate  DATE          NULL,
        SizeMB       DECIMAL(10,2) NULL,
        CollectedAt  DATETIME2     NOT NULL CONSTRAINT DF_InstalledApps_CollectedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_InstalledApps_Asset FOREIGN KEY (AssetId)
            REFERENCES dbo.Assets(Id) ON DELETE CASCADE
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_InstalledApps_Asset' AND object_id = OBJECT_ID(N'dbo.InstalledApps'))
    CREATE INDEX IX_InstalledApps_Asset ON dbo.InstalledApps(AssetId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_InstalledApps_NameVer' AND object_id = OBJECT_ID(N'dbo.InstalledApps'))
    CREATE INDEX IX_InstalledApps_NameVer ON dbo.InstalledApps(Name, Version);
GO

/* ---------- Groups (was GRPS array) ---------- */
IF OBJECT_ID(N'dbo.Groups', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Groups (
        Id           INT           IDENTITY(1,1) PRIMARY KEY,
        Name         NVARCHAR(128) NOT NULL UNIQUE,
        Description  NVARCHAR(512) NULL,
        Color        NVARCHAR(16)  NOT NULL,
        Type         NVARCHAR(16)  NOT NULL,
        Rule         NVARCHAR(512) NULL,
        CreatedAt    DATETIME2     NOT NULL CONSTRAINT DF_Groups_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt    DATETIME2     NOT NULL CONSTRAINT DF_Groups_UpdatedAt DEFAULT SYSUTCDATETIME()
    );
END;
GO

/* ---------- GroupMembers (manual membership only) ---------- */
IF OBJECT_ID(N'dbo.GroupMembers', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GroupMembers (
        GroupId  INT          NOT NULL,
        AssetId  NVARCHAR(64) NOT NULL,
        CONSTRAINT PK_GroupMembers PRIMARY KEY (GroupId, AssetId),
        CONSTRAINT FK_GroupMembers_Group FOREIGN KEY (GroupId)
            REFERENCES dbo.Groups(Id) ON DELETE CASCADE,
        CONSTRAINT FK_GroupMembers_Asset FOREIGN KEY (AssetId)
            REFERENCES dbo.Assets(Id) ON DELETE CASCADE
    );
END;
GO

/* ---------- Packages (was REPO array) ---------- */
IF OBJECT_ID(N'dbo.Packages', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Packages (
        Id            INT           IDENTITY(1,1) PRIMARY KEY,
        Name          NVARCHAR(256) NOT NULL,
        Version       NVARCHAR(64)  NOT NULL,
        Vendor        NVARCHAR(128) NULL,
        Category      NVARCHAR(64)  NULL,
        SizeBytes     BIGINT        NULL,
        SHA256        CHAR(64)      NULL,
        Signed        BIT           NOT NULL CONSTRAINT DF_Packages_Signed DEFAULT 0,
        Description   NVARCHAR(512) NULL,
        Status        NVARCHAR(16)  NULL,
        OldVersion    NVARCHAR(64)  NULL,
        LastDeployed  DATETIME2     NULL,
        DetectedAt    DATETIME2     NOT NULL CONSTRAINT DF_Packages_DetectedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_Package_NameVer UNIQUE (Name, Version)
    );
END;
GO

/* ---------- ActivityLog (was LOGS array) ---------- */
IF OBJECT_ID(N'dbo.ActivityLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ActivityLog (
        Id         BIGINT         IDENTITY(1,1) PRIMARY KEY,
        Timestamp  DATETIME2      NOT NULL CONSTRAINT DF_ActivityLog_Timestamp DEFAULT SYSUTCDATETIME(),
        Level      NVARCHAR(8)    NOT NULL,
        Category   NVARCHAR(32)   NOT NULL,
        Host       NVARCHAR(64)   NULL,
        Code       NVARCHAR(32)   NULL,
        Message    NVARCHAR(1024) NOT NULL,
        [User]     NVARCHAR(128)  NULL
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Log_Timestamp' AND object_id = OBJECT_ID(N'dbo.ActivityLog'))
    CREATE INDEX IX_Log_Timestamp ON dbo.ActivityLog(Timestamp DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Log_Level' AND object_id = OBJECT_ID(N'dbo.ActivityLog'))
    CREATE INDEX IX_Log_Level ON dbo.ActivityLog(Level) WHERE Level = 'err';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Log_Host' AND object_id = OBJECT_ID(N'dbo.ActivityLog'))
    CREATE INDEX IX_Log_Host ON dbo.ActivityLog(Host) WHERE Host IS NOT NULL;
GO

/* ---------- Schedules (was SCHEDS array) ---------- */
IF OBJECT_ID(N'dbo.Schedules', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Schedules (
        Id           INT           IDENTITY(1,1) PRIMARY KEY,
        Name         NVARCHAR(128) NOT NULL,
        PackageId    INT           NULL,
        TargetGroup  NVARCHAR(128) NOT NULL,
        NextRun      DATETIME2     NOT NULL,
        [Repeat]     NVARCHAR(32)  NOT NULL,
        Status       NVARCHAR(16)  NOT NULL CONSTRAINT DF_Schedules_Status DEFAULT 'pending',
        CreatedBy    NVARCHAR(128) NULL,
        CreatedAt    DATETIME2     NOT NULL CONSTRAINT DF_Schedules_CreatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_Schedules_Package FOREIGN KEY (PackageId)
            REFERENCES dbo.Packages(Id)
    );
END;
GO

/* ---------- Changelog (was CLOG array) ---------- */
IF OBJECT_ID(N'dbo.Changelog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Changelog (
        Id           INT            IDENTITY(1,1) PRIMARY KEY,
        Version      NVARCHAR(16)   NULL,
        Timestamp    DATETIME2      NOT NULL CONSTRAINT DF_Changelog_Timestamp DEFAULT SYSUTCDATETIME(),
        Who          NVARCHAR(128)  NOT NULL,
        Type         NVARCHAR(16)   NOT NULL,
        Message      NVARCHAR(512)  NOT NULL,
        Detail       NVARCHAR(MAX)  NULL,
        CanRollback  BIT            NOT NULL CONSTRAINT DF_Changelog_CanRollback DEFAULT 0
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Changelog_Timestamp' AND object_id = OBJECT_ID(N'dbo.Changelog'))
    CREATE INDEX IX_Changelog_Timestamp ON dbo.Changelog(Timestamp DESC);
GO

/* Sessions table is auto-created by connect-mssql-v2 on first run. */
