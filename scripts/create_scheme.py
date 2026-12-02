#!/usr/bin/env python3
"""
Create a shared Xcode scheme for the Capacitor iOS project.

Capacitor's generated project ships without a shared scheme. Xcode creates
one on first open on a developer machine, but a headless CI build never gets
that chance, so `xcodebuild -scheme App` fails with
"scheme App not found".

Writing the scheme into `App.xcodeproj/xcshareddata/xcschemes/` makes it
visible to xcodebuild in the same way Xcode itself would.

Usage:  python3 scripts/create_scheme.py ios/App/App.xcodeproj App
"""

import os
import sys

SCHEME_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1600"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "{target_id}"
               BuildableName = "{target_name}.app"
               BlueprintName = "{target_name}"
               ReferencedContainer = "container:{project_name}.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
      </Testables>
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target_id}"
            BuildableName = "{target_name}.app"
            BlueprintName = "{target_name}"
            ReferencedContainer = "container:{project_name}.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target_id}"
            BuildableName = "{target_name}.app"
            BlueprintName = "{target_name}"
            ReferencedContainer = "container:{project_name}.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
"""


def find_target_id(project_dir, target_name):
    """Reads the native target's UUID out of project.pbxproj."""
    pbxproj = os.path.join(project_dir, "project.pbxproj")
    if not os.path.exists(pbxproj):
        return None

    with open(pbxproj, "r", encoding="utf-8") as handle:
        lines = handle.readlines()

    # A native target is declared as:
    #   <uuid> /* App */ = {
    #       isa = PBXNativeTarget;
    # so the UUID and the name are on the line before the isa line.
    in_section = False
    previous = None
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("/* Begin PBXNativeTarget section */"):
            in_section = True
            continue
        if stripped.startswith("/* End PBXNativeTarget section */"):
            break
        if not in_section:
            continue
        if "isa = PBXNativeTarget;" in stripped:
            if previous and "/*" in previous and "*/ = {" in previous:
                target_id = previous.split("/*")[0].strip()
                name = previous.split("/*")[1].split("*/")[0].strip()
                if name == target_name:
                    return target_id
            previous = None
            continue
        if previous is None and "/*" in stripped and "*/ = {" in stripped:
            previous = stripped
    return None


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: create_scheme.py <path-to.xcodeproj> [target-name]",
              file=sys.stderr)
        return 2

    project_dir = os.path.abspath(sys.argv[1])
    target_name = sys.argv[2] if len(sys.argv) > 2 else "App"
    project_name = os.path.splitext(os.path.basename(project_dir))[0]

    if not project_dir.endswith(".xcodeproj"):
        print(f"error: {project_dir} is not a .xcodeproj", file=sys.stderr)
        return 1
    if not os.path.isdir(project_dir):
        print(f"error: {project_dir} does not exist", file=sys.stderr)
        return 1

    target_id = find_target_id(project_dir, target_name)
    if not target_id:
        print(f"error: could not find the {target_name} target in "
              f"{project_name}.xcodeproj", file=sys.stderr)
        return 1

    schemes_dir = os.path.join(project_dir, "xcshareddata", "xcschemes")
    os.makedirs(schemes_dir, exist_ok=True)
    scheme_path = os.path.join(schemes_dir, f"{target_name}.xcscheme")

    content = SCHEME_TEMPLATE.format(
        target_id=target_id,
        target_name=target_name,
        project_name=project_name,
    )
    with open(scheme_path, "w", encoding="utf-8") as handle:
        handle.write(content)

    print(f"Created shared scheme: {scheme_path}")
    print(f"  target: {target_name} ({target_id})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
