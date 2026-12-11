// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "IpRotate",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "IpRotate", targets: ["IpRotate"]),
    ],
    targets: [
        .target(
            name: "IpRotate",
            resources: [.copy("bridge.js"), .copy("web")]
        ),
    ]
)
